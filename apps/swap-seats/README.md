# Swap Seats

*Sit in the examiner's chair.* An HSC Mathematics app where students learn by marking, not just answering.

**Live version:** https://claude.ai/artifact/7c5sBWsn6NY17VZP1nCBmG

## What it does

Pick a course, a topic and a question set, then work through four scenes:

| Scene | Teaching phase | Idea |
| --- | --- | --- |
| **1. The Dial** | I do | See how a worked answer earns its marks |
| **2. Ghost Student** | We do | Mark a "ghost" student's working together |
| **3. Plant the Bug** | You do | Plant an error in a solution and see whether it gets caught |
| **4. Print** | Take it away | Print a topic test and its marking guidelines |

Topics covered (NSW Mathematics Standard 2, Advanced, Extension 1 and Extension 2):

- Advanced: differential calculus, integral calculus, financial maths, random variables, series, trigonometric equations, trigonometric identities
- Extension 1: further calculus skills
- Extension 2: introduction to complex numbers
- Standard 2: normal distribution, trigonometry

## Files

| Path | Contents |
| --- | --- |
| `index.html`, `app.js`, `app.css`, `snapshot.css` | The app |
| `parse.js` | Question parser |
| `data/families.json`, `data/mcp/*.json` | Question banks and menus, one per topic |
| `content/<topic>/family.json`, `content/<topic>/diagrams/` | Topic content and diagrams |
| `print/<topic>/` | Printable topic tests (`paper-*.jpg`) and marking guidelines (`guide-*.jpg`) |
| `vendor/` | KaTeX, for rendering maths |

## Run it locally

The app loads its data with `fetch`, so open it through a local web server rather than double-clicking `index.html`:

```bash
cd apps/swap-seats
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Note on the printable pages

This copy was taken from the published version of the app. Most of the printable page images in `print/` (the topic tests and marking guidelines) are **not included yet**; only the first few Differential Calculus pages are. The rest of the app is complete. The full set lives in the original project and can be added from there.
