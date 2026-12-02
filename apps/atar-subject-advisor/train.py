"""Train the prediction models and precompute everything the app shows.

Models (all XGBoost):
  1. HSC mark model: one model across all courses (course is a categorical feature), trained with
     quantile loss at the 10th / 50th / 90th percentiles -> Lower / Predicted / Upper.
  2. ATAR model: quantile regression from Year 10 features straight to ATAR (sanity check / range).
  3. ATAR-range classifier: <70, 70-80, 80-90, 90+.
Plus k-means clustering of the academic vectors.

Evaluation: train on HSC cohorts 2021-2024, test on 2025 (students the model never saw).
Then refit on all past cohorts and predict for the current Year 10 cohort.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd
import xgboost as xgb
from sklearn.cluster import KMeans
from sklearn.decomposition import PCA
from sklearn.metrics import accuracy_score, confusion_matrix, mean_absolute_error
from sklearn.preprocessing import StandardScaler

from nsw import COURSES
from vectors import AREAS, year10_features

HERE = Path(__file__).parent
DATA, MODELS = HERE / "data", HERE / "models"
QUANTILES = [0.1, 0.5, 0.9]
TEST_COHORT = 2025
ATAR_BINS = [0, 70, 80, 90, 100]
ATAR_LABELS = ["Below 70", "70-80", "80-90", "90+"]
COURSE_CODES = list(COURSES)


def load():
    students = pd.read_csv(DATA / "students.csv", dtype={"maths_pathway": str})
    grades = pd.read_csv(DATA / "report_grades.csv")
    hsc = pd.read_csv(DATA / "hsc_results.csv")
    atar = pd.read_csv(DATA / "atar.csv")
    feats = year10_features(grades, students)
    return students, grades, hsc, atar, feats


def course_frame(feats: pd.DataFrame, ids, courses) -> pd.DataFrame:
    X = feats.loc[ids].reset_index(drop=True)
    X["course"] = pd.Categorical(courses, categories=COURSE_CODES)
    return X


def fit_quantile(X, y, n=400):
    m = xgb.XGBRegressor(objective="reg:quantileerror", quantile_alpha=np.array(QUANTILES), n_estimators=n,
                         learning_rate=0.04, max_depth=4, subsample=0.85, colsample_bytree=0.8,
                         min_child_weight=3, enable_categorical=True, tree_method="hist", random_state=0)
    m.fit(X, y)
    return m


def predict_q(m, X, widen=1.0):
    q = np.sort(m.predict(X), axis=1)  # guard against quantile crossing
    q[:, 0] = q[:, 1] - widen * (q[:, 1] - q[:, 0])
    q[:, 2] = q[:, 1] + widen * (q[:, 2] - q[:, 1])
    return q


def calibrate(q, y, target=0.80):
    """Smallest widening factor that makes the 10-90 interval cover `target` of held-out results."""
    for f in np.arange(1.0, 3.01, 0.02):
        lo = q[:, 1] - f * (q[:, 1] - q[:, 0])
        hi = q[:, 1] + f * (q[:, 2] - q[:, 1])
        if np.mean((y >= lo) & (y <= hi)) >= target:
            return round(float(f), 2)
    return 3.0


def main():
    MODELS.mkdir(exist_ok=True)
    students, grades, hsc, atar, feats = load()
    past_ids = set(students.query("status == 'past'").anon_id)
    hsc["mark_pct"] = hsc.hsc_mark * 100 / hsc.mark_out_of
    test = hsc.cohort == TEST_COHORT
    metrics = {}

    # ---- 1. HSC mark quantile model ----------------------------------------------------
    Xtr = course_frame(feats, hsc.anon_id[~test], hsc.course[~test])
    Xte = course_frame(feats, hsc.anon_id[test], hsc.course[test])
    m = fit_quantile(Xtr, hsc.mark_pct[~test])
    q = predict_q(m, Xte)
    yte = hsc.mark_pct[test].to_numpy()
    base = hsc[~test].groupby("course").mark_pct.mean()
    metrics["hsc_mark"] = {
        "test_rows": int(test.sum()),
        "mae_model": round(mean_absolute_error(yte, q[:, 1]), 2),
        "mae_baseline_course_average": round(mean_absolute_error(yte, hsc.course[test].map(base)), 2),
        "interval_coverage_10_90": round(float(np.mean((yte >= q[:, 0]) & (yte <= q[:, 2]))), 3),
        "avg_interval_width": round(float(np.mean(q[:, 2] - q[:, 0])), 1),
    }
    f_mark = calibrate(q, yte)
    qc = predict_q(m, Xte, f_mark)
    metrics["hsc_mark"].update(widen_factor=f_mark, avg_interval_width_calibrated=round(float(np.mean(qc[:, 2] - qc[:, 0])), 1))
    per_course = (pd.DataFrame({"course": hsc.course[test].to_numpy(), "err": np.abs(yte - q[:, 1])})
                  .groupby("course").err.agg(["mean", "size"]).round(2))
    metrics["hsc_mark_by_course"] = {c: {"mae": r["mean"], "n": int(r["size"])} for c, r in per_course.iterrows()}

    # ---- 2. ATAR regression + 3. ATAR range classifier ---------------------------------
    a = atar.set_index("anon_id")
    tr_ids = a.index[a.cohort != TEST_COHORT]
    te_ids = a.index[a.cohort == TEST_COHORT]
    ma = fit_quantile(feats.loc[tr_ids], a.atar[tr_ids], n=300)
    qa = predict_q(ma, feats.loc[te_ids])
    metrics["atar"] = {
        "test_students": len(te_ids),
        "mae_model": round(mean_absolute_error(a.atar[te_ids], qa[:, 1]), 2),
        "mae_baseline_school_median": round(mean_absolute_error(a.atar[te_ids], np.full(len(te_ids), a.atar[tr_ids].median())), 2),
        "interval_coverage_10_90": round(float(np.mean((a.atar[te_ids] >= qa[:, 0]) & (a.atar[te_ids] <= qa[:, 2]))), 3),
    }
    f_atar = calibrate(qa, a.atar[te_ids].to_numpy())
    metrics["atar"]["widen_factor"] = f_atar
    ycls = pd.cut(a.atar, ATAR_BINS, labels=False, right=False)
    clf = xgb.XGBClassifier(n_estimators=250, learning_rate=0.05, max_depth=3, subsample=0.85,
                            colsample_bytree=0.8, random_state=0)
    clf.fit(feats.loc[tr_ids], ycls[tr_ids])
    pc = clf.predict(feats.loc[te_ids])
    metrics["atar_class"] = {
        "labels": ATAR_LABELS,
        "accuracy": round(accuracy_score(ycls[te_ids], pc), 3),
        "within_one_range": round(float(np.mean(np.abs(ycls[te_ids].to_numpy() - pc) <= 1)), 3),
        "confusion": confusion_matrix(ycls[te_ids], pc, labels=range(4)).tolist(),
    }

    # ---- Refit on all past cohorts and predict ------------------------------------------
    Xall = course_frame(feats, hsc.anon_id, hsc.course)
    m = fit_quantile(Xall, hsc.mark_pct)
    m.save_model(MODELS / "hsc_mark_quantile.json")
    imp = pd.Series(m.get_booster().get_score(importance_type="gain")).sort_values(ascending=False)
    metrics["feature_importance"] = (imp / imp.sum()).round(4).head(15).to_dict()

    # Predictions: each past cohort is predicted by models trained on the OTHER past cohorts
    # (cross-fitting), so comparing past students' predictions with their actual results is honest.
    # The current Year 10 cohort is predicted by models trained on all past cohorts.
    cohort_of = students.set_index("anon_id").cohort
    past_cohorts = sorted(atar.cohort.unique())
    ma_all = fit_quantile(feats.loc[a.index], a.atar, n=300)
    clf.fit(feats.loc[a.index], ycls)
    clf_all = clf
    pred_parts, atar_parts = [], []
    for target in past_cohorts + ["current"]:
        if target == "current":
            mm, mq, mc = m, ma_all, clf_all
            ids = list(cohort_of.index[~cohort_of.isin(past_cohorts)])
        else:
            tr = hsc.cohort != target
            mm = fit_quantile(course_frame(feats, hsc.anon_id[tr], hsc.course[tr]), hsc.mark_pct[tr])
            tr_a = a.index[a.cohort != target]
            mq = fit_quantile(feats.loc[tr_a], a.atar[tr_a], n=300)
            mc = xgb.XGBClassifier(n_estimators=250, learning_rate=0.05, max_depth=3, subsample=0.85,
                                   colsample_bytree=0.8, random_state=0).fit(feats.loc[tr_a], ycls[tr_a])
            ids = list(cohort_of.index[cohort_of == target])
        ids_rep = np.repeat(ids, len(COURSE_CODES))
        courses_rep = COURSE_CODES * len(ids)
        qp = predict_q(mm, course_frame(feats, ids_rep, courses_rep), f_mark).clip(0, 100)
        pred_parts.append(pd.DataFrame({"anon_id": ids_rep, "course": courses_rep,
                                        "lower": qp[:, 0], "predicted": qp[:, 1], "upper": qp[:, 2]}))
        qa = predict_q(mq, feats.loc[ids], f_atar).clip(30, 99.95)
        proba = mc.predict_proba(feats.loc[ids])
        part = pd.DataFrame({"anon_id": ids, "atar_lower": qa[:, 0], "atar_predicted": qa[:, 1], "atar_upper": qa[:, 2]})
        for k, lab in enumerate(ATAR_LABELS):
            part[f"p_{lab}"] = proba[:, k]
        atar_parts.append(part)
    pd.concat(pred_parts).round(2).to_csv(DATA / "predictions.csv", index=False)
    atar_pred = pd.concat(atar_parts)
    atar_pred.round(3).to_csv(DATA / "atar_predictions.csv", index=False)

    # ---- Clustering of academic vectors --------------------------------------------------
    V = feats[[f"vec_{x}" for x in AREAS]]
    Z = StandardScaler().fit_transform(V)
    km = KMeans(n_clusters=5, n_init=20, random_state=0).fit(Z)
    xy = PCA(n_components=2, random_state=0).fit_transform(Z)
    clus = pd.DataFrame({"anon_id": feats.index, "cluster": km.labels_, "pc1": xy[:, 0], "pc2": xy[:, 1]})
    prof = V.rename(columns=lambda c: c[4:]).assign(cluster=km.labels_).groupby("cluster").mean()
    names = name_clusters(prof)
    clus["cluster_name"] = clus.cluster.map(names)
    clus.round(4).to_csv(DATA / "clusters.csv", index=False)
    metrics["clusters"] = {names[k]: prof.loc[k].round(2).to_dict() for k in prof.index}

    (MODELS / "metrics.json").write_text(json.dumps(metrics, indent=2))
    print(json.dumps({k: v for k, v in metrics.items() if k in ("hsc_mark", "atar", "atar_class")}, indent=2))
    print("clusters:", clus.cluster_name.value_counts().to_dict())


def name_clusters(prof: pd.DataFrame) -> dict[int, str]:
    """Readable archetype names from each cluster's profile, relative to the others."""
    overall = prof.mean(axis=1)
    rel = prof.sub(prof.mean(axis=0), axis=1)
    names = {}
    for k in prof.index:
        lvl = overall[k]
        level = ("High achievers" if lvl >= overall.quantile(.8) else
                 "Needs support" if lvl <= overall.quantile(.2) else None)
        stem = rel.loc[k, ["MAT", "SCI"]].mean() - rel.loc[k, ["ENG", "GEO"]].mean()
        arts = rel.loc[k, ["MUS", "IND"]].mean() - rel.loc[k, ["MAT", "SCI", "ENG", "GEO"]].mean()
        lean = ("STEM-leaning" if stem > .25 else "Humanities-leaning" if stem < -.25 else
                "Creative & practical" if arts > .2 else "Balanced")
        names[k] = f"{level} ({lean[0].lower() + lean[1:] if not lean.startswith('STEM') else lean})" if level else lean
    # keep names unique
    seen = {}
    for k, n in list(names.items()):
        seen[n] = seen.get(n, 0) + 1
        if seen[n] > 1:
            names[k] = f"{n} {seen[n]}"
    return names


if __name__ == "__main__":
    main()
