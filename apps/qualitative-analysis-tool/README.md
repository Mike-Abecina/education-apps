# Qualitative Analysis Tool (clean rebuild)

Analyses open-ended survey comments in three steps:

1. **Topics**: groups comments into themes (BERTopic, or TF-IDF + NMF in demo mode), with the comments behind each theme.
2. **Labels**: you enter up to 10 coding categories and a zero-shot model (`valhalla/distilbart-mnli-12-9`) labels every comment against them, with no training data needed.
3. **Sentiment**: a fine-tuned T5 model (`mrm8488/t5-base-finetuned-imdb-sentiment`) scores each comment, and results download as CSV.

This is an unbranded rebuild of the core logic of a tool I built in a previous role. It has no company branding, no Dropbox integration and no EC2 subprocesses, and it runs on 60 made-up sample comments (`sample_comments.csv`).

![Topics](screenshot_1_topics.png)

Video tour (37 seconds, narrated): [`explainer_voiceover.mp4`](explainer_voiceover.mp4)

## Run it

```bash
pip install -r requirements.txt
streamlit run app.py
```

If `transformers` or the Hugging Face Hub isn't available, the app falls back to **demo mode** (lexicon sentiment, TF-IDF labelling, TF-IDF + NMF topics) so the interface still works. The screenshots and video were recorded in demo mode. Install `bertopic` to get BERTopic topics as in the original.
