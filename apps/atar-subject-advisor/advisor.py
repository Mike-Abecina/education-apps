"""Subject-selection logic on top of the trained models' predictions."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

from nsw import COURSES, aggregate_to_atar, band_for, scale_mark
from vectors import year10_features

DATA = Path(__file__).with_name("data")
CURVE = [("A", .10), ("B", .23), ("C", .40), ("D", .17), ("E", .10)]
Z80 = 2.563  # width of a 10th-90th percentile interval in standard deviations


@dataclass
class Store:
    students: pd.DataFrame
    feats: pd.DataFrame
    pred: pd.DataFrame
    atar_pred: pd.DataFrame
    clusters: pd.DataFrame
    hsc: pd.DataFrame
    atar: pd.DataFrame
    grades: pd.DataFrame


def load_store() -> Store:
    students = pd.read_csv(DATA / "students.csv", dtype={"maths_pathway": str})
    grades = pd.read_csv(DATA / "report_grades.csv")
    hsc = pd.read_csv(DATA / "hsc_results.csv")
    hsc["mark_pct"] = hsc.hsc_mark * 100 / hsc.mark_out_of
    return Store(students=students.set_index("anon_id"), feats=year10_features(grades, students),
                 pred=pd.read_csv(DATA / "predictions.csv"), atar_pred=pd.read_csv(DATA / "atar_predictions.csv").set_index("anon_id"),
                 clusters=pd.read_csv(DATA / "clusters.csv").set_index("anon_id"), hsc=hsc,
                 atar=pd.read_csv(DATA / "atar.csv").set_index("anon_id"), grades=grades)


def eligibility(s: Store, sid: str) -> dict[str, str]:
    """Prerequisites a school would typically apply. Returns course -> reason if NOT eligible."""
    f, st = s.feats.loc[sid], s.students.loc[sid]
    path, m10, e10 = st.maths_pathway, f.get("y10_MAT", 3), f.get("y10_ENG", 3)
    elect = {st.elective_1, st.elective_2}
    out = {}
    if not (path == "5.3" and m10 >= 4):
        out["MATX1"] = "Needs Stage 5.3 Maths with a B or better"
    if not (path == "5.3" and m10 >= 4.5):
        out["MATX2"] = "Needs Stage 5.3 Maths with an A"
    if not (path == "5.3" or (path == "5.2" and m10 >= 4)):
        out["MAA"] = "Needs Stage 5.3 Maths, or 5.2 with a B or better"
    if e10 < 4:
        out["ENGX"] = "Needs a B or better in Year 10 English"
    if "JAP" not in elect:
        out["JAPC"] = "Needs Japanese in Years 9-10"
    if "FRE" not in elect:
        out["FREC"] = "Needs French in Years 9-10"
    return out


def grade_from_percentile(p: float) -> str:
    """p = share of past school students in the course that this student is predicted to beat."""
    top = 1 - p
    acc = 0.0
    for g, share in CURVE:
        acc += share
        if top <= acc:
            return g
    return "E"


def course_table(s: Store, sid: str) -> pd.DataFrame:
    p = s.pred[s.pred.anon_id == sid].set_index("course")
    inel = eligibility(s, sid)
    rows = []
    for code, info in COURSES.items():
        r = p.loc[code]
        hist = s.hsc[s.hsc.course == code].mark_pct.to_numpy()
        pct = float(np.mean(hist < r.predicted)) if len(hist) else 0.5
        per_year = max(1, round(len(hist) / max(1, s.hsc.cohort.nunique())))
        rank = max(1, int(round((1 - pct) * per_year)) + 1)
        k = 0.5 if info["units"] == 1 else 1.0  # extension courses are reported out of 50
        rows.append(dict(
            code=code, class_code=f"11{info['class_code']}", subject=info["label"], group=info["group"],
            units=info["units"],
            atar_contrib=float(scale_mark(code, r.predicted)),
            grade=grade_from_percentile(pct),
            lower=round(r.lower * k), predicted=round(r.predicted * k), upper=round(r.upper * k),
            band=band_for(code, r.predicted), rank=f"{min(rank, per_year)} of {per_year}",
            eligible=code not in inel, reason=inel.get(code, ""),
            pred_pct=r.predicted, lower_pct=r.lower, upper_pct=r.upper,
        ))
    return pd.DataFrame(rows).sort_values("atar_contrib", ascending=False).reset_index(drop=True)


def recommend(tbl: pd.DataFrame, max_sciences: int = 2) -> pd.DataFrame:
    """Greedy pick that maximises predicted ATAR contribution under NSW pattern-of-study rules."""
    t = tbl.set_index("code")
    ok = lambda c: bool(t.loc[c, "eligible"])
    picks: list[tuple[str, str]] = []
    # English (2 units compulsory)
    eng = "ENGA" if t.loc["ENGA", "atar_contrib"] >= t.loc["ENS", "atar_contrib"] - 1 else "ENS"
    picks.append((eng, "Compulsory English: the higher-contributing course"))
    if eng == "ENGA" and ok("ENGX") and t.loc["ENGX", "pred_pct"] >= 70:
        picks.append(("ENGX", "Predicted E3 or better, and it scales strongly"))
    # Maths
    if ok("MATX2") and t.loc["MATX2", "pred_pct"] >= 70:
        picks += [("MAA", "Required alongside Extension maths"), ("MATX1", "Predicted E3+ in Extension 1"),
                  ("MATX2", "Predicted E3+ in Extension 2")]
    elif ok("MATX1") and t.loc["MATX1", "pred_pct"] >= 65:
        picks += [("MAA", "Required alongside Extension 1"), ("MATX1", "Strong predicted result in a high-scaling course")]
    elif ok("MAA") and t.loc["MAA", "pred_pct"] >= 65:
        picks.append(("MAA", "Predicted Band 4+ in Advanced, which outscales Standard"))
    else:
        picks.append(("MAS", "Keeps maths options open with a stronger predicted result"))
    units = sum(t.loc[c, "units"] for c, _ in picks)
    chosen = {c for c, _ in picks}
    sciences = 0
    for c, r in t.iterrows():
        if units >= 12:
            break
        if c in chosen or r.units != 2 or r.group in ("english", "maths") or not r.eligible:
            continue
        if r.group == "science":
            if sciences >= max_sciences:
                continue
            sciences += 1
        picks.append((c, f"Predicted {r.band}, contributes about {r.atar_contrib:.1f} per unit"))
        chosen.add(c)
        units += 2
    out = t.loc[[c for c, _ in picks]].reset_index()
    out["why"] = [w for _, w in picks]
    return out


def best_ten(scaled: np.ndarray, units: np.ndarray, is_eng2: np.ndarray) -> np.ndarray:
    """Vectorised best-10-units aggregate (rows = simulations, cols = courses)."""
    n, k = scaled.shape
    totals = np.zeros(n)
    eng_scores = np.where(is_eng2, scaled, -np.inf)
    e_idx = eng_scores.argmax(axis=1)
    has_eng = is_eng2.any()
    for i in range(n):
        left, total = 10, 0.0
        used = np.zeros(k, bool)
        if has_eng:
            total += scaled[i, e_idx[i]] * 2
            left -= 2
            used[e_idx[i]] = True
        for j in np.argsort(-scaled[i]):
            if left <= 0:
                break
            if used[j]:
                continue
            take = min(units[j], left)
            total += scaled[i, j] * take
            left -= take
        totals[i] = total
    return totals


def atar_estimate(tbl: pd.DataFrame, codes: list[str], n: int = 1500, rho: float = 0.6, seed: int = 0) -> dict:
    """Monte Carlo ATAR range for a set of courses, using each course's predicted mark interval.
    Results share a common 'how the year goes' factor (rho) so they move together, as in real life."""
    if not codes:
        return {}
    t = tbl.set_index("code").loc[codes]
    rng = np.random.default_rng(seed)
    common = rng.normal(0, 1, (n, 1))
    z = np.sqrt(rho) * common + np.sqrt(1 - rho) * rng.normal(0, 1, (n, len(codes)))
    sd = ((t.upper_pct - t.lower_pct) / Z80).to_numpy()
    marks = np.clip(t.pred_pct.to_numpy() + z * sd, 0, 100)
    scaled = np.column_stack([scale_mark(c, marks[:, j]) for j, c in enumerate(codes)])
    units = t.units.to_numpy()
    is_eng2 = np.array([COURSES[c]["group"] == "english" and COURSES[c]["units"] == 2 for c in codes])
    agg = best_ten(scaled, units, is_eng2)
    atars = aggregate_to_atar(agg)
    return dict(lower=float(np.percentile(atars, 10)), median=float(np.median(atars)),
                upper=float(np.percentile(atars, 90)), units=int(units.sum()),
                valid=bool(is_eng2.any() and units.sum() >= 10))
