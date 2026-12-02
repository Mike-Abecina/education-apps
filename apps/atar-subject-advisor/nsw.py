"""NSW subjects, bands, scaling and ATAR rules used by the synthetic data and the app.

The shapes follow NESA/UAC practice (bands from HSC marks; scaled marks out of 50 per unit;
aggregate = best 10 units incl. 2 units of English; ATAR = percentile rank of the aggregate).
The per-course numbers are illustrative approximations, NOT official UAC scaling values.
"""
from __future__ import annotations

import numpy as np
from scipy.stats import norm

# ---- Years 7-10 -------------------------------------------------------------------------
YEAR_7_8 = dict(ENG="ENG", MAT="MAT", SCI="SCI", HIS="HUM", GEO="HUM", PDH="PDH",
                VIS="ART", MUS="ART", TEC="TEC", FRE="LAN")
YEAR_9_10_CORE = dict(ENG="ENG", MAT="MAT", SCI="SCI", HIS="HUM", GEO="HUM", PDH="PDH")
ELECTIVES_9_10 = {
    "COM": dict(title="Commerce", domain="HUM", interest="business"),
    "VIS": dict(title="Visual Arts", domain="ART", interest="arts"),
    "MUS": dict(title="Music", domain="ART", interest="arts"),
    "DRA": dict(title="Drama", domain="ART", interest="arts"),
    "JAP": dict(title="Japanese", domain="LAN", interest="lang"),
    "FRE": dict(title="French", domain="LAN", interest="lang"),
    "IST": dict(title="iSTEM", domain="TEC", interest="tech"),
    "FOT": dict(title="Food Technology", domain="TEC", interest="tech"),
    "PAS": dict(title="Physical Activity and Sports Studies", domain="PDH", interest="pdh"),
}
SUBJECT_TITLES_7_10 = {**{k: v["title"] for k, v in ELECTIVES_9_10.items()},
                       **dict(ENG="English", MAT="Mathematics", SCI="Science", HIS="History", GEO="Geography",
                              PDH="PDHPE", TEC="Technology (Mandatory)")}

# ---- HSC courses ------------------------------------------------------------------------
# cohort_mu: strength of the state candidature (in population SDs) - drives scaling.
# mix: which domain abilities the course draws on.
def _c(title, units, group, mix, mu, mean=76, sd=11, interest=None, pop=-0.2, needs_lang=None, premium=0.0):
    return dict(title=title, units=units, group=group, mix=mix, cohort_mu=mu, hsc_mean=mean, hsc_sd=sd,
                interest=interest, popularity=pop, needs_lang=needs_lang, premium=premium)

COURSES = {
    "ENS":   _c("English Standard", 2, "english", dict(ENG=.8, HUM=.2), -0.60, 72, 10),
    "ENGA":  _c("English Advanced", 2, "english", dict(ENG=.85, HUM=.15), 0.35, 80, 8),
    "ENGX":  _c("English Extension 1", 1, "english", dict(ENG=1.0), 1.10, 82, 9),
    "MAS":   _c("Mathematics Standard 2", 2, "maths", dict(MAT=.9, SCI=.1), -0.35, 72, 13),
    "MAA":   _c("Mathematics Advanced", 2, "maths", dict(MAT=.9, SCI=.1), 0.55, 78, 14),
    "MATX1": _c("Mathematics Extension 1", 1, "maths", dict(MAT=1.0), 1.10, 76, 16),
    "MATX2": _c("Mathematics Extension 2", 1, "maths", dict(MAT=1.0), 1.60, 78, 13),
    "BIO":   _c("Biology", 2, "science", dict(SCI=.7, ENG=.3), 0.20, 75, 11, pop=.3),
    "CHE":   _c("Chemistry", 2, "science", dict(SCI=.5, MAT=.5), 0.70, 76, 12, pop=.1),
    "PHY":   _c("Physics", 2, "science", dict(SCI=.45, MAT=.55), 0.75, 76, 12, pop=0),
    "EES":   _c("Earth and Environmental Science", 2, "science", dict(SCI=.7, HUM=.3), 0.00, 74, 11),
    "MOD":   _c("Modern History", 2, "hsie", dict(HUM=.55, ENG=.45), 0.25, 77, 10, pop=.1),
    "ANC":   _c("Ancient History", 2, "hsie", dict(HUM=.6, ENG=.4), 0.05, 75, 11),
    "LEG":   _c("Legal Studies", 2, "hsie", dict(HUM=.55, ENG=.45), 0.20, 77, 10, interest="business", pop=.1),
    "BUS":   _c("Business Studies", 2, "hsie", dict(HUM=.6, ENG=.25, MAT=.15), -0.05, 75, 11, interest="business", pop=.2),
    "ECO":   _c("Economics", 2, "hsie", dict(HUM=.45, MAT=.35, ENG=.2), 0.75, 77, 11, interest="business", pop=-.1),
    "GEOH":  _c("Geography", 2, "hsie", dict(HUM=.7, SCI=.3), 0.00, 76, 10),
    "SOR":   _c("Studies of Religion II", 2, "hsie", dict(HUM=.5, ENG=.5), 0.15, 79, 9, pop=-.3),
    "PDHH":  _c("PDHPE", 2, "pdh", dict(PDH=.6, SCI=.2, ENG=.2), -0.20, 75, 11, interest="pdh", pop=.2),
    "CAFS":  _c("Community and Family Studies", 2, "pdh", dict(PDH=.5, HUM=.3, ENG=.2), -0.45, 76, 10, interest="pdh"),
    "VISA":  _c("Visual Arts", 2, "arts", dict(ART=.8, ENG=.2), 0.00, 82, 8, interest="arts"),
    "MUS1":  _c("Music 1", 2, "arts", dict(ART=.9, ENG=.1), -0.15, 84, 8, interest="arts"),
    "DRAM":  _c("Drama", 2, "arts", dict(ART=.7, ENG=.3), 0.05, 82, 8, interest="arts"),
    "SEN":   _c("Software Engineering", 2, "tech", dict(TEC=.5, MAT=.5), 0.25, 75, 12, interest="tech"),
    "EGS":   _c("Engineering Studies", 2, "tech", dict(MAT=.4, SCI=.3, TEC=.3), 0.45, 76, 11, interest="tech"),
    "DT":    _c("Design and Technology", 2, "tech", dict(TEC=.8, ART=.2), -0.10, 80, 9, interest="tech"),
    "FOTH":  _c("Food Technology", 2, "tech", dict(TEC=.6, PDH=.4), -0.60, 74, 11, interest="tech"),
    "JAPC":  _c("Japanese Continuers", 2, "language", dict(LAN=.9, ENG=.1), 0.80, 82, 9, interest="lang", needs_lang="JAP", premium=1.0),
    "FREC":  _c("French Continuers", 2, "language", dict(LAN=.9, ENG=.1), 0.85, 82, 9, interest="lang", needs_lang="FRE", premium=1.0),
}
for code, info in COURSES.items():
    stem = code.rstrip("0123456789") if code.startswith("MATX") else code
    info["class_code"] = f"{code[:3]}X{code[-1]}1AA" if code.startswith("MATX") else (
        "ENGX11AB" if code == "ENGX" else f"{code[:3]}001AA")
    info["label"] = f"{info['units']} unit {info['title']}"


# ---- Bands, scaling, ATAR ---------------------------------------------------------------
def band_for(code: str, mark_pct: float) -> str:
    """mark_pct: HSC mark as a percentage of the maximum."""
    if COURSES[code]["units"] == 1:
        return "E4" if mark_pct >= 90 else "E3" if mark_pct >= 70 else "E2" if mark_pct >= 50 else "E1"
    for b, cut in ((6, 90), (5, 80), (4, 70), (3, 60), (2, 50)):
        if mark_pct >= cut:
            return f"Band {b}"
    return "Band 1"


def scale_mark(code, mark_pct):
    """Course-specific monotone transform of HSC mark (%) to a scaled mark out of 50 per unit."""
    info = COURSES[code]
    ability_equiv = info["cohort_mu"] + 0.8 * (np.asarray(mark_pct, float) - info["hsc_mean"]) / info["hsc_sd"]
    raw = 30 + 8.5 * ability_equiv + info["premium"]
    return 50.0 / (1.0 + np.exp(-(raw - 25.0) / 9.0))


# State-wide reference: aggregate (out of 500) -> percentile among ATAR-eligible students.
_STATE_AGG = None

def _state_aggregates():
    global _STATE_AGG
    if _STATE_AGG is None:
        rng = np.random.default_rng(7)
        a = rng.normal(0, 1, 200_000) + 0.15 + rng.normal(0, .25, 200_000)
        raw = 30 + 8.5 * a
        _STATE_AGG = np.sort(10 * 50.0 / (1.0 + np.exp(-(raw - 25.0) / 9.0)))
    return _STATE_AGG


def aggregate_to_atar(agg):
    """ATAR is a rank against the whole age group; ~58% of the age group are ATAR-eligible."""
    ref = _state_aggregates()
    f = np.searchsorted(ref, np.asarray(agg, float)) / len(ref)
    atar = np.clip((0.42 + 0.58 * f) * 100, 30, 99.95)
    atar = np.floor(atar / 0.05) * 0.05
    return np.round(atar, 2) if np.ndim(atar) else round(float(atar), 2)
