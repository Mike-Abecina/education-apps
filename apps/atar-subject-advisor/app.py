"""Subject Selection Advisor: Year 10 -> HSC predictions, ATAR contributions and subject advice.

All students are synthetic. IDs are anonymised codes; there are no names or other PII.
Run:  streamlit run app.py
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
import streamlit as st

from advisor import atar_estimate, course_table, load_store, recommend
from nsw import COURSES
from vectors import AREAS

st.set_page_config(page_title="Subject Selection Advisor", layout="wide")
HERE = Path(__file__).parent
RED, GREEN = "#f7a1a1", "#d9fbef"
AREA_NAMES = dict(ENG="English", MAT="Maths", SCI="Science", PDH="PDHPE", MUS="Performing arts",
                  GEO="Humanities", IND="Design & visual arts")


@st.cache_resource(show_spinner="Loading models and data...")
def store():
    return load_store()


@st.cache_data
def metrics():
    return json.loads((HERE / "models" / "metrics.json").read_text())


@st.cache_data
def table_for(sid: str) -> pd.DataFrame:
    return course_table(store(), sid)


S = store()
M = metrics()

# ---------------- sidebar ----------------
st.sidebar.title("Subject Selection Advisor")
st.sidebar.caption("Year 10 grades → predicted HSC results, ATAR contributions and subject advice.")
group = st.sidebar.radio("Students", ["Current Year 10 (2026)", "Past students (compare with actual HSC)"])
status = "current" if group.startswith("Current") else "past"
ids = sorted(S.students.index[S.students.status == status])
st.sidebar.info("All data is **synthetic**. Students are shown only as anonymised IDs; no names or personal details.")

# ---------------- filter bar (mirrors the original dashboard) ----------------
def clear():
    st.session_state.sid = ids[0]
    st.session_state.subj = "All"
    st.session_state.ranks = False


if st.session_state.get("sid") not in ids:
    st.session_state.sid = ids[0]
bar = st.columns([2.2, 2.2, 0.8, 2.3, 2.3])
sid = bar[0].selectbox("Student ID", ids, key="sid")
tbl = table_for(sid)
if st.session_state.get("subj") not in ["All"] + list(tbl.subject):
    st.session_state.subj = "All"
subj = bar[1].selectbox("Subject Title", ["All"] + list(tbl.subject), key="subj")
bar[2].markdown("<div style='height:28px'></div>", unsafe_allow_html=True)
bar[2].button("Clear", on_click=clear)
with bar[4]:
    st.markdown(f"<div style='display:flex;align-items:center;gap:8px;margin-top:6px'><span style='background:{RED};width:28px;height:18px;display:inline-block'></span>ATAR - Rank Based</div>"
                f"<div style='display:flex;align-items:center;gap:8px;margin-top:6px'><span style='background:{GREEN};width:28px;height:18px;display:inline-block'></span>HSC - Achievement Based</div>",
                unsafe_allow_html=True)

st_info = S.students.loc[sid]
ap = S.atar_pred.loc[sid]
cl = S.clusters.loc[sid]
k = st.columns(5)
k[0].metric("Maths pathway (Yr 9-10)", f"Stage {st_info.maths_pathway}")
k[1].metric("Year 9-10 electives", f"{st_info.elective_1}, {st_info.elective_2}")
k[2].metric("Learner profile", cl.cluster_name)
k[3].metric("Predicted ATAR range", f"{ap.atar_lower:.0f}–{ap.atar_upper:.0f}", f"most likely {ap.atar_predicted:.0f}", delta_color="off", delta_arrow="off")
if status == "past":
    k[4].metric("Actual ATAR", f"{S.atar.loc[sid, 'atar']:.2f}")
else:
    probs = {c[2:]: ap[c] for c in ap.index if c.startswith("p_")}
    best = max(probs, key=probs.get)
    k[4].metric("Most likely ATAR range", best, f"{probs[best]:.0%} chance", delta_color="off", delta_arrow="off")

tab1, tab2, tab3, tab4, tab5 = st.tabs(["📋 Predictions by subject", "🎯 Recommended subjects",
                                        "🧭 Academic vector & clusters", "📈 How accurate is it?", "ℹ️ About the data"])

# ---------------- tab 1: the dashboard ----------------
with tab1:
    show_ranks = st.toggle("Show Ranks", key="ranks")
    hide_inel = st.toggle("Hide subjects where prerequisites aren't met", value=True)
    taken = set(S.hsc[S.hsc.anon_id == sid].course) if status == "past" else set()
    only_taken = status == "past" and st.toggle("Only subjects this student actually took", value=True)
    view = tbl if subj == "All" else tbl[tbl.subject == subj]
    if only_taken:
        view = view[view.code.isin(taken)]
    elif hide_inel:
        view = view[view.eligible]
    out = pd.DataFrame({
        "Class Code": view.class_code, "Subject Title": view.subject,
        "ATAR Contributor": view.atar_contrib.round(1), "Grade": view.grade,
        "Lower Prediction": view.lower, "Predicted Score": view.predicted, "Upper Prediction": view.upper,
    })
    if show_ranks:
        out.insert(3, "Predicted Rank", view["rank"].to_numpy())
    if status == "past":
        actual = S.hsc[S.hsc.anon_id == sid].set_index("course")
        out["Actual HSC"] = [f"{int(actual.loc[c, 'hsc_mark'])}" if c in actual.index else "" for c in view.code]
    out["Band"] = view.band.to_numpy()
    out["Prerequisite"] = np.where(view.eligible, "", "⚠ " + view.reason)

    def colour(col):
        if col.name in ("ATAR Contributor", "Predicted Rank"):
            return [f"background-color:{RED}"] * len(col)
        if col.name in ("Grade", "Lower Prediction", "Predicted Score", "Upper Prediction"):
            return [f"background-color:{GREEN}"] * len(col)
        return [""] * len(col)

    sty = out.style.apply(colour).format({"ATAR Contributor": "{:.1f}"})
    st.dataframe(sty, hide_index=True, use_container_width=True, height=min(1060, 38 + 35 * len(out)))
    st.caption("**ATAR Contributor**: predicted scaled mark out of 50 per unit (how much the subject would add to the ATAR aggregate). "
               "**Grade**: predicted Year 11 grade against past students at this school. "
               "**Lower / Predicted / Upper**: predicted HSC mark with an 80% range (Extension courses are out of 50). "
               + ("**Actual HSC** shows what this past student really got. Their predictions come from models trained only on *other* cohorts, so the comparison is fair." if status == "past" else ""))

# ---------------- tab 2: recommendation + what-if ----------------
with tab2:
    rec = recommend(tbl)
    est = atar_estimate(tbl, list(rec.code))
    c1, c2 = st.columns([3, 2])
    with c1:
        st.subheader("Suggested pattern of study")
        st.dataframe(pd.DataFrame({"Subject": rec.subject, "Units": rec.units, "Predicted": rec.predicted,
                                   "Band": rec.band, "ATAR Contributor": rec.atar_contrib.round(1), "Why": rec.why}),
                     hide_index=True, use_container_width=True)
        st.caption(f"{est['units']} units, built to maximise predicted ATAR contribution under NSW rules "
                   "(2 units of English, Extension courses need their prerequisites, at most 2 sciences). "
                   "Interest and career plans matter as much as scaling: use this as a conversation starter.")
    with c2:
        st.subheader("Try your own combination")
        eligible = tbl[tbl.eligible]
        default = [l for l in rec.subject if l in set(eligible.subject)]
        choice = st.multiselect("Subjects", list(eligible.subject), default=default)
        codes = list(eligible.set_index("subject").loc[choice, "code"]) if choice else []
        mine = atar_estimate(tbl, codes) if codes else None
        fig = go.Figure()
        for name, e, colr in [("Suggested", est, "#2f6bff"), ("Your choice", mine, "#e65300")]:
            if e:
                fig.add_trace(go.Scatter(x=[e["lower"], e["upper"]], y=[name, name], mode="lines",
                                         line=dict(width=14, color=colr), opacity=.35, showlegend=False))
                fig.add_trace(go.Scatter(x=[e["median"]], y=[name], mode="markers+text", text=[f"{e['median']:.1f}"],
                                         textposition="top center", marker=dict(size=14, color=colr), showlegend=False))
        fig.update_layout(height=220, margin=dict(l=0, r=0, t=10, b=0), xaxis_title="Estimated ATAR (80% range)",
                          xaxis_range=[40, 100])
        st.plotly_chart(fig, use_container_width=True)
        if mine and not mine["valid"]:
            st.warning("A valid ATAR needs at least 10 units including 2 units of English.")
        elif mine:
            st.caption(f"{mine['units']} units. Estimate uses each subject's predicted range, with results "
                       "allowed to move together (a good or bad year affects every subject).")

# ---------------- tab 3: academic vector & clusters ----------------
with tab3:
    vec = S.feats.loc[sid, [f"vec_{a}" for a in AREAS]].to_numpy()
    cohort_ids = S.students.index[S.students.status == status]
    avg = S.feats.loc[cohort_ids, [f"vec_{a}" for a in AREAS]].mean().to_numpy()
    c1, c2 = st.columns(2)
    with c1:
        st.subheader("Academic vector")
        labels = [AREA_NAMES[a] for a in AREAS]
        fig = go.Figure()
        fig.add_trace(go.Scatterpolar(r=list(avg) + [avg[0]], theta=labels + [labels[0]], name="Cohort average",
                                      line=dict(color="#9aa3b8", dash="dot")))
        fig.add_trace(go.Scatterpolar(r=list(vec) + [vec[0]], theta=labels + [labels[0]], name=sid, fill="toself",
                                      line=dict(color="#2f6bff")))
        fig.update_layout(polar=dict(radialaxis=dict(range=[1, 5], tickvals=[1, 2, 3, 4, 5],
                                                     ticktext=["E", "D", "C", "B", "A"])),
                          height=380, margin=dict(l=30, r=30, t=20, b=20), legend=dict(orientation="h"))
        st.plotly_chart(fig, use_container_width=True)
        st.caption("Recency-weighted average grade per learning area across Years 7-10 (Year 10 counts 4×, Year 7 1×). "
                   "Maths 5.2 / 5.1 grades are capped at C, as in the original Academic Vectors code.")
    with c2:
        st.subheader("Learner profiles (k-means clusters)")
        cd = S.clusters.join(S.students.status)
        fig = px.scatter(cd, x="pc1", y="pc2", color="cluster_name", opacity=.45, height=380,
                         labels=dict(pc1="", pc2="", cluster_name="Profile"))
        me = cd.loc[[sid]]
        fig.add_trace(go.Scatter(x=me.pc1, y=me.pc2, mode="markers+text", text=[sid], textposition="top center",
                                 marker=dict(size=16, color="black", symbol="star"), showlegend=False))
        fig.update_layout(margin=dict(l=0, r=0, t=10, b=0), xaxis=dict(showticklabels=False),
                          yaxis=dict(showticklabels=False))
        st.plotly_chart(fig, use_container_width=True)
    st.subheader(f"Past students with the same profile: {cl.cluster_name}")
    same = S.clusters.index[(S.clusters.cluster_name == cl.cluster_name)]
    past_same = [i for i in same if i in S.atar.index]
    c1, c2 = st.columns(2)
    if past_same:
        c1.plotly_chart(px.histogram(S.atar.loc[past_same], x="atar", nbins=20, height=280,
                                     labels=dict(atar="ATAR")).update_layout(margin=dict(l=0, r=0, t=10, b=0), yaxis_title="Students"),
                        use_container_width=True)
        top = (S.hsc[S.hsc.anon_id.isin(past_same)].groupby("course")
               .agg(students=("anon_id", "nunique"), avg_mark=("mark_pct", "mean")).sort_values("students", ascending=False).head(10))
        top.index = [COURSES[c]["title"] for c in top.index]
        c2.dataframe(top.round(1).rename(columns=dict(students="Students", avg_mark="Average mark (%)")), use_container_width=True)

# ---------------- tab 4: accuracy ----------------
with tab4:
    st.markdown("Models are tested on the **2025 HSC cohort**, which the models never saw during training (trained on 2021-2024).")
    h, a, c = M["hsc_mark"], M["atar"], M["atar_class"]
    k = st.columns(4)
    k[0].metric("HSC mark error (avg)", f"±{h['mae_model']}", f"vs ±{h['mae_baseline_course_average']} using course averages", delta_color="off", delta_arrow="off")
    k[1].metric("ATAR error (avg)", f"±{a['mae_model']}", f"vs ±{a['mae_baseline_school_median']} guessing the school median", delta_color="off", delta_arrow="off")
    k[2].metric("ATAR range correct", f"{c['accuracy']:.0%}", f"{c['within_one_range']:.0%} within one range", delta_color="off", delta_arrow="off")
    k[3].metric("Ranges widened to cover", "80%", f"marks ×{h['widen_factor']}, ATAR ×{a['widen_factor']}", delta_color="off", delta_arrow="off")
    if "pipeline_backtest" in M:
        b = M["pipeline_backtest"]
        st.success(f"**Full pipeline backtest on {b['students']} past students:** Year 10 grades + the subjects they took → "
                   f"estimated ATAR was off by **{b['mae']} points on average**; {b['within_5']:.0%} were within 5 points, "
                   f"and {b['coverage_10_90']:.0%} of actual ATARs fell inside the estimated range.")
    c1, c2 = st.columns(2)
    cm = np.array(c["confusion"])
    c1.plotly_chart(px.imshow(cm, x=c["labels"], y=c["labels"], text_auto=True, color_continuous_scale="Blues", height=340,
                              labels=dict(x="Predicted ATAR range", y="Actual ATAR range")).update_layout(margin=dict(l=0, r=0, t=30, b=0), title="ATAR range classifier"),
                    use_container_width=True)
    def pretty(f):
        if f == "gpa_9_10": return "Average grade, Years 9-10"
        if f == "maths_pathway": return "Maths pathway (5.3/5.2/5.1)"
        if f == "course": return "Which HSC course"
        if f == "vec_Core": return "Vector: core average"
        head, code = f.split("_", 1)
        from nsw import SUBJECT_TITLES_7_10
        name = AREA_NAMES.get(code) or SUBJECT_TITLES_7_10.get(code, code)
        return {"vec": f"Vector: {name}", "y10": f"Year 10 {name}", "y9": f"Year 9 {name}",
                "trend": f"Trend: {name}"}.get(head, f)
    fi = pd.Series(M["feature_importance"]).sort_values()
    fi.index = [pretty(x) for x in fi.index]
    c2.plotly_chart(px.bar(fi, orientation="h", height=340, labels=dict(value="Share of importance", index=""))
                    .update_layout(margin=dict(l=0, r=0, t=30, b=0), showlegend=False, title="What the HSC mark model relies on"),
                    use_container_width=True)
    pc = pd.DataFrame(M["hsc_mark_by_course"]).T
    pc.index = [COURSES[x]["title"] for x in pc.index]
    st.dataframe(pc.rename(columns=dict(mae="Average error (marks %)", n="Test results")).sort_values("Average error (marks %)"),
                 use_container_width=True)

# ---------------- tab 5: about ----------------
with tab5:
    st.markdown("""
**What this is.** A demonstration of using Year 7-10 report grades to predict HSC results and guide Year 11 subject choice.
The app follows the original *Academic Vectors* approach (grades → recency-weighted learning-area vector) and adds
XGBoost models for prediction.

**The data is synthetic.** 900 made-up students (5 past HSC cohorts of 150, plus a current Year 10 cohort of 150), identified only by anonymised IDs.
It was generated to behave like a real NSW school:
- abilities are correlated across learning areas and drift a little each year, so Year 7 grades are a good but imperfect guide to Year 12;
- Years 7-10 grades follow an A 10% / B 23% / C 40% / D 17% / E 10% curve within each class, and Years 9-10 Maths is streamed into 5.3 / 5.2 / 5.1;
- students choose Year 11 courses from their strengths, interests and prerequisites;
- HSC marks and bands, per-course scaling (scaled marks out of 50 per unit), best-10-units aggregates and percentile-rank ATARs mimic NESA/UAC processes.

**Not official.** Scaling and ATAR numbers are approximations for demonstration, not UAC values. Predictions describe likely
outcomes for students *like* this one; they shouldn't be used alone to decide a real student's subjects.
""")
    g = S.grades.Result.value_counts(normalize=True).reindex(list("ABCDE")) * 100
    st.plotly_chart(px.bar(g, height=260, labels=dict(value="% of report grades", index="Grade"))
                    .update_layout(margin=dict(l=0, r=0, t=10, b=0), showlegend=False), use_container_width=True)
