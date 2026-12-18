# Index Tracker

Pick one or more indexes, choose a **From** and **To** date, and see start and end values, change, yearly growth,
high and low, a chart, a table and a CSV. Covers forex, stock indexes, metals and commodities, and inflation and price
indexes. Static site on GitHub Pages; Python collects the data on a schedule from free sources.

```
GitHub Actions (daily) -> build_data.py -> data/*.json (committed) -> GitHub Pages
Browser: loads catalog.json + the series you pick, does the maths locally
Firebase (optional): Google sign-in + Firestore for saved views synced across devices
```

## Set up (about 10 minutes)

1. Create a GitHub repo and upload every file in this folder to the top level (no folders needed).
   The one exception: the workflow file must live at `.github/workflows/update-and-deploy.yml`. In the repo choose
   **Add file > Create new file**, type `.github/workflows/update-and-deploy.yml` as the name (typing the slashes makes the
   folders), paste the contents of the uploaded `update-and-deploy.yml`, and commit. You can then delete the top-level copy.
2. Repo **Settings > Pages > Source: GitHub Actions**.
3. Repo **Settings > Actions > General > Workflow permissions: Read and write**.
4. Optional: get a free key at <https://fred.stlouisfed.org/docs/api/api_key.html> and add it as repo secret
   `FRED_API_KEY`. It unlocks the monthly US CPI and PPI series (and OECD-sourced monthly CPI for India, UK, Japan).
5. **Actions > Update data and deploy > Run workflow.** Open the log: each series prints `ok` or `FAIL`.
   After it finishes, your site is at `https://<user>.github.io/<repo>/`.

It then refreshes itself every day. If a source fails, the previous data for that series is kept.

### Preview locally with fake data

```
python make_demo_data.py
python -m http.server 8000     # open http://localhost:8000
```

The demo data is synthetic and the page shows a banner saying so. The real data run replaces it (demo files are
never carried forward). Delete the `data` folder before committing if you generated demo data.

### Page features

- Pick indexes from the list on the left (search, or filter by Forex / Stocks / Metals / Inflation), then set From and To or use a preset.
- Number format: the header button switches between 1,00,000 (Indian) and 100,000 (international). It defaults to Indian grouping for browsers set to India time.
- Table view and download: CSV for the selected period.

### Tests

```
python -m unittest discover -s . -p "test_*.py"   # parsers and the catalog summary, against canned data
node calc.test.js                         # the From/To maths
python3 contrast.py                 # WCAG 2.2 AA contrast of every colour pair, light and dark; run after changing colours
```

## Data sources (all free)

| What | Source | Key | Notes |
|---|---|---|---|
| Forex | Frankfurter (ECB and central banks) | none | daily, from 1999 |
| Stock indexes, futures | Yahoo Finance chart endpoint | none | **unofficial**, see below |
| Gold, long history | freegoldapi.com | none | community dataset; check its licence |
| Annual inflation and CPI, 8 economies | World Bank (IMF IFS), CC BY 4.0 | none | annual only |
| Monthly CPI/PPI | FRED | free key | optional |
| India WPI | manual CSV (see below) | none | until the MoSPI adapter exists |
| India monthly CPI, official | MoSPI API | free account | adapter not written, see `probe_mospi.py` |

**Things to know before relying on it**

- **Not run against the live APIs yet.** The parsers are tested on responses shaped like the documented ones
  (World Bank and Frankfurter shapes were checked against their docs; Yahoo and freegoldapi from memory of their
  formats). The first workflow run is the real test; `status.json` and the log tell you what failed.
- **Yahoo is unofficial.** It can change or rate-limit GitHub's servers, and its terms restrict redistribution. Fine for
  a personal tool; for a public site, get a licensed source for NSE/BSE data. A failed series keeps its old data.
- **Base years.** India's CPI (2012=100) and WPI (2011-12=100) are being rebased. Keep each base as its own series.
- **Inflation rates are annual.** "From 2015 to 2020" compounds the rates for 2016..2020, so the answer equals the change
  in the CPI index between those dates.
- **Gold in INR** is gold futures times USD/INR. It leaves out Indian import duty and GST.

## Adding a series

Add an `add(...)` entry in `config.py` (or a row in `manual.json`). No front-end change needed.

## Firebase (optional)

The site works without it; saved views then live in the browser. To sync across devices:

1. Firebase console > add a **Web app**, copy its config into `firebase-config.js`.
2. Authentication > enable **Google**; add `<user>.github.io` under Authorized domains.
3. Create Firestore, then publish the rules: `firebase deploy --only firestore:rules --project <id>` (uses `firebase.json` and `firestore.rules`).

You are on Blaze, so Cloud Functions are also available. They are not needed for this design; a good use later would be a
small function that proxies live quotes (Yahoo blocks browsers via CORS) for an "as of now" figure.
Not tested against a live Firebase project.

## Manual series (for example India WPI)

Any series without a free API can be added by hand.

1. Download the data from the official source (for India's WPI, the Office of the Economic Adviser).
2. Save it as a CSV with two columns, `date,value`. Dates can be `2024-03-01`, `2024-03` or `2024`.
3. Upload it to the top level of the repo with the file name given in `manual.json` (for the example entry:
   `wpi-in-all.csv`).
4. The next data run adds it to the site. Entries whose CSV is missing are skipped.

Keep each base year as a separate series: splicing two base years needs a conversion factor, and a wrong one silently
distorts the chart.
