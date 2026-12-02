"""Qualitative Analysis Tool: unbranded rebuild.

Upload survey comments -> explore topics -> label with your own categories
(zero-shot classification) and/or score sentiment (T5) -> download CSV.

Run:  streamlit run app.py
"""
from pathlib import Path

import pandas as pd
import plotly.express as px
import streamlit as st

from models import find_topics, load_backend

st.set_page_config(page_title="Qualitative Analysis Tool", layout="wide")
SAMPLE = Path(__file__).with_name("sample_comments.csv")


def read_upload(f) -> pd.DataFrame | None:
    ext = f.name.rsplit(".", 1)[-1].lower()
    if ext == "csv":
        return pd.read_csv(f)
    sheets = pd.read_excel(f, sheet_name=None)
    name = st.selectbox("Choose a sheet", list(sheets)) if len(sheets) > 1 else next(iter(sheets))
    return sheets[name]


def guess_comment_cols(df: pd.DataFrame) -> list[str]:
    """Free-text columns: strings with a decent average word count."""
    cols = [
        c for c in df.columns
        if not pd.api.types.is_numeric_dtype(df[c]) and df[c].dropna().astype(str).str.split().str.len().mean() > 4
    ]
    return cols or list(df.columns)


# ---------------- sidebar ----------------
st.sidebar.title("Qualitative Analysis Tool")
prefer_real = st.sidebar.toggle("Use transformer models (T5 / zero-shot)", value=True)
mode, sentiment_fn, classify_fn = load_backend(prefer_real)
if mode == "demo":
    st.sidebar.info("Demo mode: lightweight local models (Hugging Face models unavailable).")
else:
    st.sidebar.success("Using T5 sentiment + zero-shot classification.")

# ---------------- main ----------------
st.title("Qualitative Analysis Tool")
st.caption("Upload open-ended survey responses, explore the themes, then label and score them.")

up = st.file_uploader("Upload a CSV or Excel file", type=["csv", "xls", "xlsx"])
use_sample = st.checkbox("Or use the sample dataset", value=up is None and SAMPLE.exists())

df = read_upload(up) if up else pd.read_csv(SAMPLE) if use_sample else None
if df is None:
    st.stop()

cands = guess_comment_cols(df)
com_col = st.selectbox("Column to analyse", cands)
st.dataframe(df.head(5), use_container_width=True)
texts = df[com_col].fillna("").astype(str)

# ---- Step 1: topics ----
st.header("1 · Topics")
n_topics = st.slider("Number of topics", 2, 10, 5)
topic_words, assign = find_topics(tuple(texts), n_topics)
left, right = st.columns([3, 2])
with left:
    topics = list(dict.fromkeys(topic_words["topic"]))
    grid = st.columns(3)
    for i, t in enumerate(topics):
        d = topic_words[topic_words["topic"] == t].sort_values("weight")
        fig = px.bar(d, x="weight", y="word", orientation="h", height=210, title=t)
        fig.update_layout(margin=dict(l=0, r=0, t=30, b=0), xaxis=dict(visible=False),
                          yaxis_title=None, title_font_size=14)
        grid[i % 3].plotly_chart(fig, use_container_width=True, key=f"topic_{t}")
with right:
    topic = st.selectbox("Read comments for", sorted(set(assign)))
    examples = texts[[a == topic for a in assign]].head(6)
    for t in examples:
        st.markdown(f"> {t}")

# ---- Step 2: categories ----
st.sidebar.markdown("### Code categories")
st.sidebar.caption("Fill in categories for this data; make them as distinct as you can.")
labels = [st.sidebar.text_input(f"Label {i}", key=f"lab{i}") for i in range(1, 11)]
labels = [l.strip() for l in labels if l.strip()]

st.header("2 · Label and score")
c1, c2 = st.columns(2)
run_label = c1.button("Option 1: Label data with categories", disabled=len(labels) < 2,
                      help="Add at least two categories in the sidebar.")
run_sent = c2.button("Option 2: Sentiment scoring")

if run_label:
    out = df.copy()
    bar = st.progress(0.0, "Labelling...")
    l1, s1, l2, s2 = [], [], [], []
    for i, t in enumerate(texts):
        res = classify_fn(t, labels)
        (a, sa), (b, sb) = res[0], res[1]
        l1.append(a); s1.append(round(sa, 3)); l2.append(b); s2.append(round(sb, 3))
        bar.progress((i + 1) / len(texts), f"Labelling... {i + 1}/{len(texts)}")
    idx = out.columns.get_loc(com_col) + 1
    for k, (name, vals) in enumerate([("label_1", l1), ("score_1", s1), ("label_2", l2), ("score_2", s2)]):
        out.insert(idx + k, name, vals)
    st.session_state["labelled"] = out

if run_sent:
    out = df.copy()
    bar = st.progress(0.0, "Scoring...")
    vals = []
    for i, t in enumerate(texts):
        vals.append(sentiment_fn(t))
        bar.progress((i + 1) / len(texts), f"Scoring... {i + 1}/{len(texts)}")
    out.insert(out.columns.get_loc(com_col) + 1, "sentiment", vals)
    st.session_state["sentiment"] = out

if "labelled" in st.session_state:
    out = st.session_state["labelled"]
    st.subheader("Labelled data")
    a, b = st.columns([1, 2])
    a.plotly_chart(px.histogram(out, y="label_1", height=300).update_layout(
        margin=dict(l=0, r=0, t=10, b=0), yaxis_title=None), use_container_width=True)
    b.dataframe(out, use_container_width=True, height=300)
    st.download_button("Download labelled CSV", out.to_csv(index=False), "file_labelled.csv", "text/csv")

if "sentiment" in st.session_state:
    out = st.session_state["sentiment"]
    st.subheader("Sentiment")
    a, b = st.columns([1, 2])
    a.plotly_chart(px.pie(out, names="sentiment", hole=0.5, height=300, color="sentiment",
                          color_discrete_map={"positive": "#2a9d8f", "negative": "#e76f51",
                                              "unsure": "#bbbbbb"}).update_layout(
        margin=dict(l=0, r=0, t=10, b=0)), use_container_width=True)
    b.dataframe(out, use_container_width=True, height=300)
    st.download_button("Download sentiment CSV", out.to_csv(index=False), "file_sentiment.csv", "text/csv")
