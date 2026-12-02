"""Backtest the full pipeline on past students: Year 10 grades + the subjects they actually took
-> estimated ATAR range (using cross-fitted predictions) vs the ATAR they actually received."""
import json
from pathlib import Path

import numpy as np

from advisor import atar_estimate, course_table, load_store

s = load_store()
rows = []
for sid in s.atar.index:
    tbl = course_table(s, sid)
    codes = list(s.hsc[s.hsc.anon_id == sid].course)
    e = atar_estimate(tbl, codes, n=400)
    rows.append((s.atar.loc[sid, "atar"], e["lower"], e["median"], e["upper"]))
r = np.array(rows)
res = {"students": len(r), "mae": round(float(np.mean(np.abs(r[:, 0] - r[:, 2]))), 2),
       "coverage_10_90": round(float(np.mean((r[:, 0] >= r[:, 1]) & (r[:, 0] <= r[:, 3]))), 3),
       "within_5": round(float(np.mean(np.abs(r[:, 0] - r[:, 2]) <= 5)), 3)}
p = Path(__file__).with_name("models") / "metrics.json"
m = json.loads(p.read_text()); m["pipeline_backtest"] = res; p.write_text(json.dumps(m, indent=2))
print(res)
