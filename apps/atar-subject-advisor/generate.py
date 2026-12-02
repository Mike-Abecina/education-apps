"""Generate a fully synthetic, NSW-style school dataset (no real students, no PII).

Design (all assumptions are illustrative, chosen to behave like a real NSW secondary school):
  * Each student has a latent general ability plus a STEM-vs-humanities lean, which together
    drive 8 correlated domain abilities. Abilities drift a little each year (individual growth
    trend + year-to-year noise), so Year 7 grades predict Year 12 well but not perfectly.
  * Years 7-10 report grades (Semesters 2 and 4) are allocated WITHIN each cohort/class on a
    curve: A 10%, B 23%, C 40%, D 17%, E 10% (C is "sound", more B than D, about as many A as E).
  * Years 9-10 Maths is streamed into 5.3 / 5.2 / 5.1 pathways and graded within each pathway.
  * Students choose Year 11-12 courses based on their strengths, interests and pathway.
  * HSC marks, bands and per-course scaling follow the shape of UAC/NESA processes:
    each course has a state cohort "strength", scaled marks are a course-specific monotone
    transform of the HSC mark (out of 50 per unit), the aggregate is the best 10 units
    (including 2 units of English) and the ATAR is a percentile rank of the aggregate.
    The numbers are approximations for demonstration, not official UAC values.

Outputs (data/):
  students.csv        anon_id, cohort (HSC year), status (past/current)
  report_grades.csv   anon_id, FileYear, FileSemester, YearLevel, ClassCode, Subject, Result
  hsc_results.csv     anon_id, cohort, course, class_code, units, hsc_mark, mark_out_of,
                      band, scaled_per_unit, atar_contrib
  atar.csv            anon_id, cohort, aggregate, atar
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from pathlib import Path

from nsw import COURSES, YEAR_7_8, YEAR_9_10_CORE, ELECTIVES_9_10, aggregate_to_atar, band_for, scale_mark

RNG = np.random.default_rng(2026)
OUT = Path(__file__).with_name("data")
PAST_COHORTS = [2021, 2022, 2023, 2024, 2025]   # HSC years, full Y7-12 history + ATAR
CURRENT_COHORT = 2028                            # currently in Year 10 (2026)
COHORT_SIZE = 150
NOW = 2026

DOMAINS = ["ENG", "MAT", "SCI", "HUM", "PDH", "ART", "TEC", "LAN"]
G_LOAD = dict(ENG=.75, MAT=.78, SCI=.80, HUM=.76, PDH=.45, ART=.45, TEC=.55, LAN=.68)
S_LOAD = dict(ENG=-.25, MAT=.40, SCI=.35, HUM=-.30, PDH=0., ART=-.10, TEC=.25, LAN=-.10)
CURVE = [("A", .10), ("B", .23), ("C", .40), ("D", .17), ("E", .10)]


def curve_grades(scores: np.ndarray) -> np.ndarray:
    """Allocate A-E within a group by rank, following the NSW-style curve."""
    n = len(scores)
    order = np.argsort(-scores, kind="stable")
    out = np.empty(n, dtype=object)
    cuts = np.round(np.cumsum([p for _, p in CURVE]) * n).astype(int)
    start = 0
    for (g, _), end in zip(CURVE, cuts):
        out[order[start:end]] = g
        start = end
    out[order[start:]] = "E"
    return out


def make_students(cohort: int, n: int, start_id: int) -> pd.DataFrame:
    g = RNG.normal(0.25, 0.95, n)          # a slightly above-state-average school
    s = RNG.normal(0, 1, n)
    rows = {"anon_id": [f"S{start_id + i:05d}" for i in range(n)], "cohort": cohort}
    for d in DOMAINS:
        resid = np.sqrt(max(1 - G_LOAD[d] ** 2 - S_LOAD[d] ** 2, .05))
        rows[f"base_{d}"] = G_LOAD[d] * g + S_LOAD[d] * s + resid * RNG.normal(0, 1, n)
    rows["trend"] = RNG.normal(0, 0.10, n)  # growth (+) or decline (-) per year, in SD units
    for c in ["arts", "tech", "lang", "pdh", "business"]:
        rows[f"int_{c}"] = RNG.normal(0, 1, n)  # interests drive electives, not grades
    return pd.DataFrame(rows)


def ability_by_year(st: pd.DataFrame) -> dict[int, pd.DataFrame]:
    """Domain ability per year level 7..12 with persistent (AR) year noise."""
    out, noise = {}, {d: np.zeros(len(st)) for d in DOMAINS}
    for yl in range(7, 13):
        for d in DOMAINS:
            noise[d] = 0.6 * noise[d] + RNG.normal(0, 0.22, len(st))
        out[yl] = pd.DataFrame({d: st[f"base_{d}"] + st["trend"] * (yl - 10) + noise[d] for d in DOMAINS})
    return out


def report_grades(st: pd.DataFrame, ab: dict[int, pd.DataFrame], cohort: int) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Years 7-10 grades, plus each student's maths pathway and electives."""
    rows = []
    n = len(st)
    # Year 9-10 maths pathway from Year 8 maths performance
    m8 = ab[8]["MAT"].to_numpy() + RNG.normal(0, .2, n)
    q = np.quantile(m8, [.40, .75])
    pathway = np.where(m8 >= q[1], "5.3", np.where(m8 >= q[0], "5.2", "5.1"))
    # two electives for Years 9-10, chosen by interest + ability
    pref = pd.DataFrame({
        code: (st[f"int_{info['interest']}"] if info["interest"] else 0) * 0.9
        + 0.4 * ab[8][info["domain"]] + RNG.normal(0, .6, n)
        for code, info in ELECTIVES_9_10.items()})
    picks = np.argsort(-pref.to_numpy(), axis=1)[:, :2]
    elect = [[pref.columns[j] for j in row] for row in picks]

    for yl in range(7, 11):
        year = cohort - (12 - yl)
        subjects = YEAR_7_8 if yl <= 8 else YEAR_9_10_CORE
        for sem in (2, 4):
            for code, dom in subjects.items():
                perf = ab[yl][dom].to_numpy() + RNG.normal(0, .35, n)
                if code == "MAT" and yl >= 9:
                    grades = np.empty(n, dtype=object)
                    for p in ("5.3", "5.2", "5.1"):
                        idx = np.where(pathway == p)[0]
                        grades[idx] = curve_grades(perf[idx])
                    ccode = [f"{yl}MAT{p.replace('.', '')}01A" for p in pathway]
                else:
                    grades = curve_grades(perf)
                    ccode = [f"{yl}{code}001A"] * n
                for i in range(n):
                    rows.append((st.anon_id[i], year, sem, yl, ccode[i], code, grades[i]))
            if yl >= 9:
                for code, info in ELECTIVES_9_10.items():
                    idx = np.array([i for i in range(n) if code in elect[i]])
                    if len(idx) == 0:
                        continue
                    perf = ab[yl][info["domain"]].to_numpy()[idx] + RNG.normal(0, .35, len(idx))
                    grades = curve_grades(perf)
                    for k, i in enumerate(idx):
                        rows.append((st.anon_id[i], year, sem, yl, f"{yl}{code}001A", code, grades[k]))
    df = pd.DataFrame(rows, columns=["anon_id", "FileYear", "FileSemester", "YearLevel", "ClassCode", "Subject", "Result"])
    extra = pd.DataFrame({"anon_id": st.anon_id, "maths_pathway": pathway,
                          "elective_1": [e[0] for e in elect], "elective_2": [e[1] for e in elect]})
    return df, extra


def choose_courses(st: pd.DataFrame, ab10: pd.DataFrame, extra: pd.DataFrame) -> list[list[str]]:
    """Year 11-12 course choice: English + Maths level by ability, then 2-unit courses by fit."""
    n = len(st)
    choices = []
    for i in range(n):
        a = ab10.iloc[i]
        path = extra.maths_pathway[i]
        noise = lambda s=.45: RNG.normal(0, s)
        chosen = []
        # English
        if a.ENG + noise(.3) > -0.35:
            chosen.append("ENGA")
            if a.ENG + noise(.35) > 1.0:
                chosen.append("ENGX")
        else:
            chosen.append("ENS")
        # Maths
        if path == "5.3" and a.MAT + noise(.3) > 0.55:
            chosen += ["MAA", "MATX1"]
            if a.MAT + noise(.3) > 1.6:
                chosen.append("MATX2")
        elif path in ("5.3", "5.2") and a.MAT + noise(.35) > -0.15:
            chosen.append("MAA")
        elif RNG.random() < 0.92:
            chosen.append("MAS")
        units = sum(COURSES[c]["units"] for c in chosen)
        # Remaining 2-unit courses by fit (ability in their domain + interest + noise)
        fit = {}
        for c, info in COURSES.items():
            if info["units"] != 2 or info["group"] in ("english", "maths"):
                continue
            if info.get("needs_lang") and extra.elective_1[i] != info["needs_lang"] and extra.elective_2[i] != info["needs_lang"]:
                continue
            score = sum(w * a[d] for d, w in info["mix"].items())
            if info["interest"]:
                score += 0.8 * st[f"int_{info['interest']}"][i]
            fit[c] = score + info.get("popularity", 0) + noise(.6)
        sciences = 0
        for c in sorted(fit, key=fit.get, reverse=True):
            if units >= 12:
                break
            if COURSES[c]["group"] == "science":
                if sciences >= 2:
                    continue
                sciences += 1
            chosen.append(c)
            units += 2
        choices.append(chosen)
    return choices


def hsc_outcomes(st: pd.DataFrame, ab12: pd.DataFrame, choices: list[list[str]]) -> tuple[pd.DataFrame, pd.DataFrame]:
    rows, atar_rows = [], []
    for i in range(len(st)):
        contribs = []
        for c in choices[i]:
            info = COURSES[c]
            perf = sum(w * ab12.iloc[i][d] for d, w in info["mix"].items()) + RNG.normal(0, .33)
            if info["interest"]:
                perf += 0.08 * st[f"int_{info['interest']}"][i]
            out_of = 50 if info["units"] == 1 else 100
            mark = info["hsc_mean"] + info["hsc_sd"] * (perf - info["cohort_mu"]) / 0.8
            mark = float(np.clip(mark, 0, 100))
            reported = round(mark * out_of / 100)
            scaled = scale_mark(c, mark)
            rows.append((st.anon_id[i], st.cohort[i], c, info["class_code"], info["units"], reported, out_of,
                         band_for(c, mark), round(scaled, 2), round(scaled * info["units"], 2)))
            contribs.append((c, info["units"], scaled))
        agg = best_ten_units(contribs)
        atar_rows.append((st.anon_id[i], st.cohort[i], round(agg, 1), aggregate_to_atar(agg)))
    hsc = pd.DataFrame(rows, columns=["anon_id", "cohort", "course", "class_code", "units", "hsc_mark", "mark_out_of",
                                      "band", "scaled_per_unit", "atar_contrib"])
    return hsc, pd.DataFrame(atar_rows, columns=["anon_id", "cohort", "aggregate", "atar"])


def best_ten_units(contribs: list[tuple[str, int, float]]) -> float:
    """Best 10 units of scaled marks, with at least 2 units of English (UAC rule)."""
    eng = [x for x in contribs if COURSES[x[0]]["group"] == "english" and x[1] == 2]
    if not eng:
        return 0.0
    best_eng = max(eng, key=lambda x: x[2])
    total, units = best_eng[2] * 2, 2
    rest = sorted([x for x in contribs if x is not best_eng], key=lambda x: -x[2])
    for _, u, s in rest:
        if units >= 10:
            break
        take = min(u, 10 - units)
        total += s * take
        units += take
    return total


def main():
    OUT.mkdir(exist_ok=True)
    all_students, all_grades, all_hsc, all_atar = [], [], [], []
    next_id = 10001
    for cohort in PAST_COHORTS + [CURRENT_COHORT]:
        st = make_students(cohort, COHORT_SIZE, next_id)
        next_id += COHORT_SIZE + int(RNG.integers(5, 40))
        ab = ability_by_year(st)
        grades, extra = report_grades(st, ab, cohort)
        past = cohort <= NOW - 1
        if not past:  # current Year 10: only grades up to the end of Year 10 (2026)
            grades = grades[grades.FileYear <= NOW]
        all_grades.append(grades)
        st_out = st[["anon_id", "cohort"]].assign(status="past" if past else "current").merge(extra, on="anon_id")
        all_students.append(st_out)
        if past:
            choices = choose_courses(st, ab[10], extra)
            hsc, atar = hsc_outcomes(st, ab[12], choices)
            all_hsc.append(hsc)
            all_atar.append(atar)
    pd.concat(all_students).to_csv(OUT / "students.csv", index=False)
    pd.concat(all_grades).to_csv(OUT / "report_grades.csv", index=False)
    pd.concat(all_hsc).to_csv(OUT / "hsc_results.csv", index=False)
    pd.concat(all_atar).to_csv(OUT / "atar.csv", index=False)
    g = pd.concat(all_grades)
    print("students:", sum(len(s) for s in all_students), "| report grades:", len(g))
    print("grade mix:", (g.Result.value_counts(normalize=True).sort_index() * 100).round(1).to_dict())
    a = pd.concat(all_atar).atar
    print("ATAR: median %.1f, p10 %.1f, p90 %.1f, max %.2f" % (a.median(), a.quantile(.1), a.quantile(.9), a.max()))


if __name__ == "__main__":
    main()
