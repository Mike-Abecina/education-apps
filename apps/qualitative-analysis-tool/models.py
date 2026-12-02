"""Model backends for the qualitative analysis tool.

Real mode (needs `transformers` + `torch` and access to the Hugging Face Hub):
  - sentiment:      mrm8488/t5-base-finetuned-imdb-sentiment (T5, generates "positive"/"negative")
  - classification: valhalla/distilbart-mnli-12-9 zero-shot classification
  - topics:         BERTopic (if installed)

Demo mode (no downloads): small lexicon sentiment, TF-IDF similarity labelling,
and TF-IDF + NMF topics. Same inputs/outputs, so the UI is identical.
"""
from __future__ import annotations

import re

import pandas as pd
import streamlit as st
from sklearn.decomposition import NMF
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

T5_SENTIMENT = "mrm8488/t5-base-finetuned-imdb-sentiment"
ZERO_SHOT = "valhalla/distilbart-mnli-12-9"


@st.cache_resource(show_spinner="Loading models...")
def load_backend(prefer_real: bool = True):
    """Return (mode, sentiment_fn, classify_fn). Falls back to demo mode."""
    if prefer_real:
        try:
            from transformers import AutoModelForSeq2SeqLM, AutoTokenizer, pipeline

            tok = AutoTokenizer.from_pretrained(T5_SENTIMENT)
            t5 = AutoModelForSeq2SeqLM.from_pretrained(T5_SENTIMENT)
            zsc = pipeline("zero-shot-classification", model=ZERO_SHOT)

            def sentiment(text: str) -> str:
                ids = tok.encode(text + "</s>", return_tensors="pt", truncation=True, max_length=512)
                out = tok.decode(t5.generate(ids, max_length=2)[0], skip_special_tokens=True)
                return "positive" if "positive" in out else "negative" if "negative" in out else "unsure"

            def classify(text: str, labels: list[str]) -> list[tuple[str, float]]:
                res = zsc(text, labels)
                return list(zip(res["labels"], res["scores"]))

            return "real", sentiment, classify
        except Exception:  # no transformers, or no network to the Hub
            pass
    return "demo", _demo_sentiment, _demo_classify


# ---------- demo backends ----------
_POS = set("""good great love loved excellent easy helpful happy enjoy enjoyed amazing best fast
friendly fantastic nice smooth recommend useful clear wonderful pleased brilliant awesome""".split())
_NEG = set("""bad poor hate slow terrible awful difficult confusing expensive broken worst rude
annoying frustrating frustrated buggy crash crashes crashed unclear disappointed unhelpful late""".split())


def _demo_sentiment(text: str) -> str:
    words = re.findall(r"[a-z']+", text.lower())
    score = sum(w in _POS for w in words) - sum(w in _NEG for w in words)
    if any(w in ("not", "never", "no") for w in words):
        score = -score if abs(score) == 1 else score
    return "positive" if score > 0 else "negative" if score < 0 else "unsure"


def _demo_classify(text: str, labels: list[str]) -> list[tuple[str, float]]:
    vec = TfidfVectorizer(stop_words="english").fit(labels + [text])
    sims = cosine_similarity(vec.transform([text]), vec.transform(labels))[0]
    total = sims.sum() or 1.0
    scored = [(lab, float(s / total) if sims.sum() else 1 / len(labels)) for lab, s in zip(labels, sims)]
    return sorted(scored, key=lambda x: -x[1])


# ---------- topics ----------
@st.cache_data(show_spinner="Finding topics...")
def find_topics(docs: tuple[str, ...], n_topics: int = 6, n_words: int = 6):
    """Return (topic_words_df[topic, word, weight], per-doc topic list). BERTopic if available."""
    try:
        from bertopic import BERTopic

        model = BERTopic(nr_topics=n_topics)
        model.fit(list(docs))
        rows = [
            (f"Topic {t}", w, s)
            for t in model.get_topics()
            if t != -1
            for w, s in model.get_topic(t)[:n_words]
        ]
        assign = [f"Topic {t}" if t != -1 else "Outlier" for t in model.topics_]
        return pd.DataFrame(rows, columns=["topic", "word", "weight"]), assign
    except Exception:
        pass
    try:
        vec = TfidfVectorizer(stop_words="english", max_df=0.6, min_df=2, ngram_range=(1, 2))
        X = vec.fit_transform(docs)
    except ValueError:  # tiny or odd inputs
        vec = TfidfVectorizer()
        X = vec.fit_transform(docs)
    n_topics = max(1, min(n_topics, X.shape[0] - 1, X.shape[1]))
    nmf = NMF(n_components=n_topics, random_state=0, init="nndsvda").fit(X)
    vocab = vec.get_feature_names_out()
    rows = []
    for i, comp in enumerate(nmf.components_):
        for j in comp.argsort()[::-1][:n_words]:
            rows.append((f"Topic {i}", vocab[j], float(comp[j])))
    df = pd.DataFrame(rows, columns=["topic", "word", "weight"])
    assign = [f"Topic {i}" for i in nmf.transform(X).argmax(axis=1)]
    return df, assign
