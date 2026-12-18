"""Catalog of every series the site shows.

Each entry says WHERE the data comes from (adapter + params) and HOW to label it.
Add a line here and the next data run picks it up; the front end reads the
generated catalog.json, so no front-end change is needed.

kind:  "level"  an index / price / rate level (USD/INR, Nifty, CPI index)
       "rate"   a percentage per period (annual inflation %)
freq:  "D" daily, "M" monthly, "A" annual
"""

FX, STK, MET, INF = "Forex", "Stock indexes", "Metals & commodities", "Inflation & prices"

SERIES = []


def add(**kw):
    kw.setdefault("kind", "level")
    kw.setdefault("freq", "D")
    kw.setdefault("note", "")
    SERIES.append(kw)


# ---------------------------------------------------------------- Forex
FRANKFURTER = "https://frankfurter.dev"
for base, quote, label in [
    ("USD", "INR", "US dollar in rupees"),
    ("EUR", "INR", "Euro in rupees"),
    ("GBP", "INR", "British pound in rupees"),
    ("JPY", "INR", "Japanese yen in rupees"),
    ("EUR", "USD", "Euro in US dollars"),
    ("GBP", "USD", "British pound in US dollars"),
    ("USD", "JPY", "US dollar in yen"),
    ("USD", "CNY", "US dollar in yuan"),
    ("AUD", "USD", "Australian dollar in US dollars"),
]:
    add(
        id=f"fx-{base.lower()}-{quote.lower()}",
        name=f"{base}/{quote}",
        long_name=label,
        category=FX,
        unit=f"{quote} per {base}",
        adapter="frankfurter",
        params={"base": base, "quote": quote},
        source="Frankfurter (ECB and other central-bank reference rates)",
        source_url=FRANKFURTER,
        note="Daily reference rates, not tradable quotes. Business days only.",
    )

# ------------------------------------------------------- Stock indexes
YAHOO = "https://finance.yahoo.com"
for sym, name, country in [
    ("^NSEI", "Nifty 50", "India"),
    ("^BSESN", "BSE Sensex", "India"),
    ("^NSEBANK", "Nifty Bank", "India"),
    ("^GSPC", "S&P 500", "United States"),
    ("^DJI", "Dow Jones Industrial Average", "United States"),
    ("^IXIC", "Nasdaq Composite", "United States"),
    ("^FTSE", "FTSE 100", "United Kingdom"),
    ("^GDAXI", "DAX", "Germany"),
    ("^FCHI", "CAC 40", "France"),
    ("^N225", "Nikkei 225", "Japan"),
    ("^HSI", "Hang Seng", "Hong Kong"),
    ("000001.SS", "Shanghai Composite", "China"),
]:
    add(
        id="stk-" + "".join(ch for ch in sym.lower() if ch.isalnum()),
        name=name,
        long_name=f"{name} ({country})",
        category=STK,
        unit="index points",
        adapter="yahoo",
        params={"symbol": sym},
        source="Yahoo Finance chart endpoint (unofficial, price index closes)",
        source_url=YAHOO,
        note="Price index, dividends not reinvested. History starts where Yahoo's data starts.",
    )

# --------------------------------------------- Metals & commodities
add(
    id="met-gold-long",
    name="Gold, long history",
    long_name="Gold price, USD per troy ounce (1800 onward)",
    category=MET,
    unit="USD per oz",
    adapter="freegold",
    params={"since": "1800-01-01"},
    source="freegoldapi.com (compiled from MeasuringWorth, LBMA and futures data)",
    source_url="https://freegoldapi.com",
    note="Mixed granularity: annual early on, daily recently. Community dataset; check its licence before redistributing.",
)
for sym, ident, name, unit in [
    ("GC=F", "gold", "Gold futures", "USD per oz"),
    ("SI=F", "silver", "Silver futures", "USD per oz"),
    ("PL=F", "platinum", "Platinum futures", "USD per oz"),
    ("HG=F", "copper", "Copper futures", "USD per lb"),
    ("CL=F", "crude", "Crude oil (WTI) futures", "USD per barrel"),
]:
    add(
        id=f"met-{ident}-fut",
        name=name,
        long_name=f"{name}, front month, {unit}",
        category=MET,
        unit=unit,
        adapter="yahoo",
        params={"symbol": sym},
        source="Yahoo Finance chart endpoint (unofficial)",
        source_url=YAHOO,
        note="Continuous front-month futures; contract rolls can cause small jumps.",
    )
add(
    id="met-gold-inr",
    name="Gold futures in INR",
    long_name="Gold futures converted to rupees per troy ounce",
    category=MET,
    unit="INR per oz",
    adapter="derived",
    params={"mul": "met-gold-fut", "by": "fx-usd-inr"},
    source="Derived: Gold futures x USD/INR",
    source_url="",
    note="Pure currency conversion. Excludes Indian import duty and GST, so it will not match local retail prices.",
)

# ---------------------------------------------- Inflation & prices
WB = "https://data.worldbank.org/indicator/"
COUNTRIES = [
    ("in", "IN", "India"),
    ("us", "US", "United States"),
    ("cn", "CN", "China"),
    ("jp", "JP", "Japan"),
    ("gb", "GB", "United Kingdom"),
    ("de", "DE", "Germany"),
    ("br", "BR", "Brazil"),
    ("wld", "WLD", "World"),
]
for key, iso, cname in COUNTRIES:
    add(
        id=f"cpi-rate-{key}",
        name=f"Inflation rate, {cname}",
        long_name=f"Consumer price inflation, {cname} (annual %)",
        category=INF,
        unit="% per year",
        kind="rate",
        freq="A",
        adapter="worldbank",
        params={"country": iso, "indicator": "FP.CPI.TOTL.ZG"},
        source="World Bank / IMF International Financial Statistics (CC BY 4.0)",
        source_url=WB + "FP.CPI.TOTL.ZG",
        note="Each point is the year-on-year change in that calendar year's average CPI.",
    )
    if key != "wld":
        add(
            id=f"cpi-idx-{key}",
            name=f"Consumer price index, {cname}",
            long_name=f"Consumer price index, {cname} (2010 = 100, annual average)",
            category=INF,
            unit="index, 2010=100",
            freq="A",
            adapter="worldbank",
            params={"country": iso, "indicator": "FP.CPI.TOTL"},
            source="World Bank / IMF International Financial Statistics (CC BY 4.0)",
            source_url=WB + "FP.CPI.TOTL",
            note="Annual averages only.",
        )

# Monthly series from FRED. These are skipped unless a free FRED_API_KEY is set.
FRED = "https://fred.stlouisfed.org/series/"
for sid, ident, name, unit, note in [
    ("CPIAUCSL", "cpi-us-m", "US CPI-U, monthly", "index, 1982-84=100", "Seasonally adjusted."),
    ("PPIACO", "ppi-us-m", "US producer price index, all commodities", "index, 1982=100", "Not seasonally adjusted."),
    ("INDCPIALLMINMEI", "cpi-in-m", "India CPI, monthly (OECD)", "index, 2015=100",
     "OECD series as republished by FRED. FRED's page showed data only to Mar 2025 when checked."),
    ("GBRCPIALLMINMEI", "cpi-gb-m", "UK CPI, monthly (OECD)", "index, 2015=100", "OECD series via FRED; may end before today."),
    ("JPNCPIALLMINMEI", "cpi-jp-m", "Japan CPI, monthly (OECD)", "index, 2015=100", "OECD series via FRED; may end before today."),
]:
    add(
        id=ident,
        name=name,
        long_name=name,
        category=INF,
        unit=unit,
        freq="M",
        adapter="fred",
        params={"series_id": sid},
        source="FRED, Federal Reserve Bank of St. Louis",
        source_url=FRED + sid,
        note=note,
        requires_env="FRED_API_KEY",
    )

# Anything you download by hand (for example India's WPI from the Office of the
# Economic Adviser) goes next to manual.json in the repository root and is described there.
# See README.md.
