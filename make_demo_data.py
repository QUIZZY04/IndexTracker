"""Write SYNTHETIC demo data so you can preview the site without any API.

    python scripts/make_demo_data.py
    cd site && python -m http.server 8000      # then open http://localhost:8000

Every series is flagged demo=true; the site shows a banner and build_data.py
never carries demo data forward into a real run.
"""
import datetime as dt
import json
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(__file__))
import config  # noqa: E402
from build_data import summary  # noqa: E402

OUT = os.path.join(os.path.dirname(__file__), "..", "site", "data")
SD = os.path.join(OUT, "series")
os.makedirs(SD, exist_ok=True)


def make_dates(freq, start, end):
    out, d = [], start
    while d <= end:
        if freq == "D":
            if d.weekday() < 5:
                out.append(d)
            d += dt.timedelta(days=1)
        elif freq == "M":
            out.append(d)
            d = dt.date(d.year + (d.month == 12), d.month % 12 + 1, 1)
        else:
            out.append(d)
            d = dt.date(d.year + 1, 1, 1)
    return out


def main():
    rnd = random.Random(7)
    end = dt.date.today()
    catalog = []
    for e in config.SERIES:
        if e["freq"] == "D":
            start = dt.date(1999, 1, 4) if e["category"] != "Metals & commodities" else dt.date(2000, 8, 30)
        elif e["freq"] == "M":
            start = dt.date(1990, 1, 1)
        else:
            start = dt.date(1990, 1, 1)
        dates = make_dates(e["freq"], start, end)
        if e["kind"] == "rate":
            vals = [round(max(-1.5, rnd.gauss(4, 2.5)), 3) for _ in dates]
        else:
            x = rnd.uniform(50, 2000)
            drift = {"D": 0.00025, "M": 0.003, "A": 0.04}[e["freq"]]
            vol = {"D": 0.01, "M": 0.02, "A": 0.02}[e["freq"]]
            if e["category"] == "Inflation & prices":
                vol *= 0.2
                x = 60
            vals = []
            for _ in dates:
                x *= math.exp(rnd.gauss(drift, vol))
                vals.append(round(x, 4))
        doc = {k: e.get(k, "") for k in ("id", "name", "long_name", "category", "unit", "kind", "freq", "source", "source_url", "note")}
        doc["name"] = doc["name"]
        doc["note"] = "SYNTHETIC DEMO DATA - not real. " + doc["note"]
        doc["demo"] = True
        doc["updated"] = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
        doc["d"] = [d.isoformat() for d in dates]
        doc["v"] = vals
        with open(os.path.join(SD, e["id"] + ".json"), "w") as f:
            json.dump(doc, f, separators=(",", ":"))
        item = {k: doc[k] for k in ("id", "name", "long_name", "category", "unit", "kind", "freq", "source", "source_url", "note")}
        item.update(start=doc["d"][0], end=doc["d"][-1], last=vals[-1], n=len(vals), updated=doc["updated"])
        item["spark"], item["chg1y"] = summary(list(zip(doc["d"], vals)), doc["kind"], doc["freq"])
        catalog.append(item)
    with open(os.path.join(OUT, "catalog.json"), "w") as f:
        json.dump({"generated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="minutes"), "demo": True, "series": catalog},
                  f, separators=(",", ":"))
    print(f"wrote {len(catalog)} synthetic series to site/data")


if __name__ == "__main__":
    main()
