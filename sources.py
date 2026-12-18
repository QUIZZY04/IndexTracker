"""Fetch adapters. Standard library only, so the GitHub Action needs no installs.

Every adapter returns a list of (iso_date, value) tuples, oldest first, with
unique dates and finite positive-or-zero numbers. Parsing is separated from
fetching so it can be tested against canned responses (see tests/).
"""
import csv
import datetime as dt
import io
import json
import math
import time
import urllib.error
import urllib.parse
import urllib.request

UA = "Mozilla/5.0 (compatible; IndexTracker/1.0; personal research tool)"


class FetchError(Exception):
    pass


def http_get(url, headers=None, retries=4, timeout=60):
    """GET with retry/backoff on 429 and 5xx. Returns the body as text."""
    hdrs = {"User-Agent": UA, "Accept": "application/json,text/csv,*/*"}
    hdrs.update(headers or {})
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=hdrs)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read().decode("utf-8-sig")
        except urllib.error.HTTPError as e:
            last = f"HTTP {e.code}"
            if e.code in (429, 500, 502, 503, 504):
                wait = e.headers.get("Retry-After")
                time.sleep(min(int(wait), 60) if wait and wait.isdigit() else 2 ** (attempt + 1))
                continue
            raise FetchError(f"{last} for {url}") from e
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            last = str(e)
            time.sleep(2 ** (attempt + 1))
    raise FetchError(f"gave up on {url}: {last}")


def _clean(pairs):
    """Sort, drop duplicates (last one wins), drop non-finite values."""
    seen = {}
    for d, v in pairs:
        try:
            v = float(v)
        except (TypeError, ValueError):
            continue
        if math.isfinite(v):
            seen[d] = v
    return sorted(seen.items())


# ------------------------------------------------------------ Frankfurter
def parse_frankfurter(payload, quote):
    """v2 returns an array of {date, base, quote, rate}. v1 returned {"rates": {date: {CCY: x}}}."""
    data = json.loads(payload) if isinstance(payload, str) else payload
    out = []
    if isinstance(data, list):
        for row in data:
            if row.get("quote") == quote and (row.get("rate") or 0) > 0:
                out.append((row["date"], row["rate"]))
    elif isinstance(data, dict) and "rates" in data:
        for d, m in data["rates"].items():
            if quote in m and m[quote] > 0:
                out.append((d, m[quote]))
    else:
        raise FetchError("unexpected Frankfurter response shape")
    return _clean(out)


def fetch_frankfurter(base, quote, start="1999-01-04"):
    rows = []
    year = int(start[:4])
    today = dt.date.today()
    # 10-year windows keep each response modest and avoid the server's range limits.
    while year <= today.year:
        a = max(start, f"{year}-01-01")
        b = min(today.isoformat(), f"{year + 9}-12-31")
        url = (
            "https://api.frankfurter.dev/v2/rates?"
            + urllib.parse.urlencode({"from": a, "to": b, "base": base, "quotes": quote})
        )
        rows += parse_frankfurter(http_get(url), quote)
        year += 10
    return _clean(rows)


# ------------------------------------------------------------- World Bank
def parse_worldbank(payload):
    data = json.loads(payload) if isinstance(payload, str) else payload
    if not isinstance(data, list) or len(data) < 2 or data[1] is None:
        raise FetchError(f"World Bank returned no rows: {str(data)[:200]}")
    out = []
    for row in data[1]:
        if row.get("value") is not None:
            out.append((f"{int(row['date'])}-01-01", row["value"]))
    return _clean(out)


def fetch_worldbank(country, indicator):
    url = (
        f"https://api.worldbank.org/v2/country/{country}/indicator/{indicator}"
        "?format=json&per_page=20000"
    )
    return parse_worldbank(http_get(url))


# ------------------------------------------------------------------ Yahoo
def parse_yahoo(payload):
    data = json.loads(payload) if isinstance(payload, str) else payload
    chart = data.get("chart", {})
    if chart.get("error") or not chart.get("result"):
        raise FetchError(f"Yahoo error: {chart.get('error')}")
    res = chart["result"][0]
    stamps = res.get("timestamp") or []
    closes = res["indicators"]["quote"][0].get("close") or []
    offset = (res.get("meta") or {}).get("gmtoffset") or 0
    out = []
    for ts, c in zip(stamps, closes):
        if c is None:
            continue
        day = dt.datetime.fromtimestamp(ts + offset, dt.timezone.utc).date().isoformat()
        out.append((day, round(c, 4)))
    return _clean(out)


def fetch_yahoo(symbol):
    sym = urllib.parse.quote(symbol, safe="")
    base = f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}"
    now = int(time.time())
    attempts = [
        f"{base}?period1=-2208988800&period2={now}&interval=1d",
        f"{base}?range=max&interval=1d",
        f"{base}?range=max&interval=1mo",
    ]
    err = None
    for url in attempts:
        try:
            rows = parse_yahoo(http_get(url))
            if len(rows) > 10:
                return rows
        except (FetchError, KeyError, ValueError) as e:
            err = e
    raise FetchError(f"Yahoo gave no usable data for {symbol}: {err}")


# ------------------------------------------------------------------- FRED
def parse_fred(payload):
    data = json.loads(payload) if isinstance(payload, str) else payload
    if "observations" not in data:
        raise FetchError(f"FRED error: {str(data)[:200]}")
    return _clean((o["date"], o["value"]) for o in data["observations"] if o["value"] != ".")


def fetch_fred(series_id, api_key):
    url = "https://api.stlouisfed.org/fred/series/observations?" + urllib.parse.urlencode(
        {"series_id": series_id, "api_key": api_key, "file_type": "json"}
    )
    return parse_fred(http_get(url))


# ------------------------------------------------------- freegoldapi (gold)
def parse_freegold(payload, since):
    out = []
    for row in csv.DictReader(io.StringIO(payload)):
        d, p = (row.get("date") or "").strip(), row.get("price")
        if len(d) >= 10 and d[:10] >= since and p:
            try:
                if float(p) > 0:
                    out.append((d[:10], float(p)))
            except ValueError:
                pass
    return _clean(out)


def fetch_freegold(since="1800-01-01"):
    return parse_freegold(http_get("https://freegoldapi.com/data/latest.csv"), since)


# ------------------------------------------------------- manual CSV files
def parse_manual_csv(text):
    """CSV with header date,value. Dates may be YYYY-MM-DD, YYYY-MM or YYYY."""
    out = []
    for row in csv.DictReader(io.StringIO(text)):
        d = (row.get("date") or "").strip()
        parts = d.split("-")
        if not parts or not parts[0].isdigit():
            continue
        iso = f"{int(parts[0]):04d}-{int(parts[1]) if len(parts) > 1 else 1:02d}-{int(parts[2]) if len(parts) > 2 else 1:02d}"
        out.append((iso, row.get("value")))
    return _clean(out)


# --------------------------------------------------------------- derived
def multiply_by_fx(prices, fx):
    """prices x fx, using the latest FX rate on or before each price date."""
    out, j, last = [], 0, None
    for d, p in prices:
        while j < len(fx) and fx[j][0] <= d:
            last = fx[j][1]
            j += 1
        if last is not None:
            out.append((d, round(p * last, 4)))
    return out
