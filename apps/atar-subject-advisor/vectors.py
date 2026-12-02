"""Academic vectors: a port of the logic in Mike-Abecina/student_academic_vectors
(anonymised_student_progress.ipynb), reworked to run on a dataframe instead of SQL Server.

Kept from the original:
  * grade_number: A=5, B=4, C=3, D=2, E=1
  * math_scaler: Maths 5.2 / 5.1 results are capped at C so all pathways share one scale
  * subj_convert: subject codes -> learning areas (ENG, MAT, SCI, PDH, MUS, GEO, IND, Average)
  * recency weighting: each result is weighted by "years ago" (more recent = more weight)
  * missing learning areas filled with 3 (a "new" student is assumed sound)
  * Rasch-style progress probability with tuner k = 0.15
"""
from __future__ import annotations

import numpy as np
import pandas as pd

AREAS = ["ENG", "MAT", "SCI", "PDH", "MUS", "GEO", "IND"]
GRADE_NUM = {"A": 5, "B": 4, "C": 3, "D": 2, "E": 1}


def subj_convert(subject: str) -> str:
    """Learning-area mapping from the original notebook (abridged to subjects used here)."""
    if subject in ["BHI", "BRL", "CHD", "CHDX", "DAN", "FLM", "FOT", "FRE", "FREB", "FREC", "GER", "GRA",
                   "INE", "JAP", "JAPB", "MHI", "PAS", "PDM", "PRG", "RSS", "SNT", "SPS"]:
        return "Average"
    if subject in ["DRW", "VIS", "TEC", "SDD", "IND", "TEX", "IPT", "IST", "MCC"]:
        return "IND"
    if subject in ["BUS", "COM", "AHI", "HIS", "LEG", "SOC", "SOR", "SCH", "HSI", "ECO", "GEQ", "GEO", "HMI"]:
        return "GEO"
    if subject in ["EES", "EGS", "CHE", "BIO", "PHY", "SCI"]:
        return "SCI"
    if subject in ["DRA", "MUS", "MUT"]:
        return "MUS"
    if subject in ["ENG", "ENGA", "ENGS", "ENGX"]:
        return "ENG"
    if subject in ["PDH"]:
        return "PDH"
    if subject in ["MAT", "MATG", "MATX"]:
        return "MAT"
    return "Average"


def prepare(grades: pd.DataFrame) -> pd.DataFrame:
    g = grades.copy()
    g["Result Number"] = g["Result"].map(GRADE_NUM)
    # math_scaler: 5.2 / 5.1 classes capped at C (3) for the vector only
    capped = g["ClassCode"].str.contains(r"MAT5[12]")
    g.loc[capped, "Result Number"] = g.loc[capped, "Result Number"].clip(upper=3)
    g["L Area"] = g["Subject"].map(subj_convert)
    return g


def academic_vector(grades: pd.DataFrame, upto_year_level: int = 10) -> pd.DataFrame:
    """Recency-weighted average per learning area, per student, up to a year level."""
    g = prepare(grades)
    g = g[(g["YearLevel"] <= upto_year_level) & g["L Area"].isin(AREAS)].copy()
    g["Years Ago"] = g["YearLevel"] - 6          # Year 7 -> weight 1 ... Year 10 -> weight 4
    g["Weighted Mark"] = g["Years Ago"] * g["Result Number"]
    s = g.groupby(["anon_id", "L Area"])[["Weighted Mark", "Years Ago"]].sum()
    s["Weighted Average"] = s["Weighted Mark"] / s["Years Ago"]
    v = s["Weighted Average"].unstack().reindex(columns=AREAS).fillna(3)
    v["Core"] = v[["ENG", "MAT", "SCI", "PDH"]].mean(axis=1)
    return v.round(3)


def progress_probability(ability: pd.Series, result_number: pd.Series, tuner: float = 0.15) -> pd.Series:
    """Rasch-style probability that a result reflects progress beyond prior ability."""
    z = ability - result_number + tuner * result_number
    return np.exp(z) / (1 + np.exp(z))


def year10_features(grades: pd.DataFrame, students: pd.DataFrame) -> pd.DataFrame:
    """Model features at the end of Year 10: academic vector + recent grades + trends."""
    vec = academic_vector(grades, 10).add_prefix("vec_")
    g = grades.copy()
    g["num"] = g["Result"].map(GRADE_NUM)
    y10 = g[g.YearLevel == 10].groupby(["anon_id", "Subject"]).num.mean().unstack().add_prefix("y10_")
    y9 = g[g.YearLevel == 9].groupby(["anon_id", "Subject"]).num.mean().unstack().add_prefix("y9_")
    early = prepare(g[g.YearLevel <= 8]).query("`L Area` in @AREAS").groupby(["anon_id", "L Area"])["Result Number"].mean().unstack()
    late = prepare(g[g.YearLevel >= 9]).query("`L Area` in @AREAS").groupby(["anon_id", "L Area"])["Result Number"].mean().unstack()
    trend = (late - early).reindex(columns=AREAS).add_prefix("trend_")
    gpa = g[g.YearLevel >= 9].groupby("anon_id").num.mean().rename("gpa_9_10")
    st = students.set_index("anon_id")
    path = st["maths_pathway"].map({"5.3": 3, "5.2": 2, "5.1": 1}).rename("maths_pathway")
    feats = pd.concat([vec, y10, y9, trend, gpa, path], axis=1)
    keep = [c for c in feats.columns if not c.startswith("y9_") or c in ("y9_ENG", "y9_MAT", "y9_SCI")]
    return feats[keep]
