# Subject Selection Advisor (ATAR prediction from Year 10)

A demonstration of using Years 7-10 report grades to predict HSC results and guide Year 11 subject choice,
built on the approach in [student_academic_vectors](https://github.com/Mike-Abecina/student_academic_vectors).

**All data is synthetic.** Students appear only as anonymised IDs (e.g. `S10853`); there are no names or personal details.

![Predictions by subject](screenshot_predictions.png)

## What it does

For any Year 10 student, and for every HSC course:

| Column | Meaning |
| --- | --- |
| **ATAR Contributor** | Predicted scaled mark out of 50 per unit: what the course would add to the ATAR aggregate |
| **Predicted Rank** | Predicted position among this school's students in that course |
| **Grade** | Predicted Year 11 grade (A-E) against past students at the school |
| **Lower / Predicted / Upper** | Predicted HSC mark with an 80% range (Extension courses out of 50) |

It also:
- **recommends a pattern of study** that maximises predicted ATAR under NSW rules (2 units of English, prerequisites, at most 2 sciences) and lets you try your own combination, with an ATAR range;
- shows the student's **academic vector** and **learner profile** (k-means clusters), and how past students with the same profile went;
- reports **accuracy** on a held-out cohort, and lets you check **past students** against their real (synthetic) HSC results.

## How it works

| Step | File | Notes |
| --- | --- | --- |
| Synthetic school data | `generate.py`, `nsw.py` | 900 students: 5 past HSC cohorts (2021-25) + a current Year 10. Correlated abilities that drift year to year; A 10% / B 23% / C 40% / D 17% / E 10% grading; 5.3/5.2/5.1 maths; strength-driven subject choice; HSC bands, per-course scaling, best-10-units aggregate and percentile ATAR modelled on NESA/UAC processes (approximate, not official values). |
| Academic vectors | `vectors.py` | Port of the original notebook: A-E → 5-1, Maths 5.2/5.1 capped at C, learning-area mapping, recency-weighted averages, Rasch progress probability. Plus Year 9/10 grades and trends as model features. |
| Models | `train.py` | XGBoost quantile regression (10th/50th/90th percentiles) for HSC marks across all courses; XGBoost ATAR regression and ATAR-range classifier; k-means clustering. Ranges calibrated to 80% coverage. Past cohorts are predicted by models trained on the *other* cohorts (cross-fitting). |
| Recommendations | `advisor.py` | Prerequisites, greedy best pattern of study, Monte Carlo ATAR range for any subject set. |
| Backtest | `backtest.py` | Year 10 grades + actual subjects → ATAR estimate vs actual, for all 750 past students. |
| App | `app.py` | Streamlit. |

## Results on held-out data

| | Model | Simple baseline |
| --- | --- | --- |
| HSC mark (2025 cohort, unseen) | ±6.2 marks | ±8.9 (course average) |
| ATAR from Year 10 (2025 cohort) | ±5.1 | ±11.7 (school median) |
| ATAR range (4 classes) | 61% exact, 97% within one range | |
| Full pipeline, 750 past students | ±4.9 ATAR, 61% within 5 points, 89% inside range | |

These are on synthetic data, so they show the method works end to end, not how accurate it would be at a real school.

## Run it

```bash
pip install -r requirements.txt
python generate.py     # optional: regenerate synthetic data
python train.py        # optional: retrain models
python backtest.py     # optional: pipeline backtest
streamlit run app.py
```

The generated data and trained outputs are committed, so `streamlit run app.py` works straight away.
