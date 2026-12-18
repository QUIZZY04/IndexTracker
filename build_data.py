"""Fetch every series in config.py and write the static JSON the site reads.

    python scripts/build_data.py            # all series
    python scripts/build_data.py --only fx-usd-inr stk-nsei

If a fetch fails, the previous file for that series is kept, so one flaky API
never empties the site. Exit code is 1 only if NOTHING could be produced.
"""
import argparse
import bisect
import datetime as dt
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
import config  # noqa: E402
import sources as S  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
OUT = os.path.join(ROOT, "site", "data")
SERIES_DIR = os.path.join(OUT, "series")
MANUAL_DIR = os.path.join(ROOT, "manual")


def meta_of(entry):
    keys = ("id", "name", "long_name", "category", "unit", "kind", "freq", "source", "source_url", "note")
    return {k: entry.get(k, "") for k in keys}


def summary(rows, kind, freq):
    """Sparkline values (about a year, or the last 10 yearly points) and the 1-year % change for picker rows."""
    d = [r[0] for r in rows]
    v = [r[1] for r in rows]
    last = dt.date.fromisoformat(d[-1])
    year_ago = (last - dt.timedelta(days=365)).isoformat()
    if freq == "A":
        pts = v[-10:]
    else:
        pts = v[bisect.bisect_left(d, year_ago):]
        if len(pts) < 2:
            pts = v[-2:]
    if len(pts) > 40:
        idx = sorted({round(i * (len(pts) - 1) / 39) for i in range(40)})
        pts = [pts[i] for i in idx]
    chg = None
    if kind == "level":
        j = bisect.bisect_right(d, year_ago) - 1
        if j >= 0 and v[j]:
            chg = round((v[-1] / v[j] - 1) * 100, 2)
    return [round(x, 4) for x in pts], chg


def read_existing(sid):
    path = os.path.join(SERIES_DIR, f"{sid}.json")
    try:
        with open(path, encoding="utf-8") as f:
            doc = json.load(f)
        return None if doc.get("demo") else doc  # never carry demo data forward
    except (OSError, ValueError):
        return None


def write_series(entry, rows):
    doc = meta_of(entry)
    doc["updated"] = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    doc["d"] = [r[0] for r in rows]
    doc["v"] = [r[1] for r in rows]
    with open(os.path.join(SERIES_DIR, f"{entry['id']}.json"), "w", encoding="utf-8") as f:
        json.dump(doc, f, separators=(",", ":"), ensure_ascii=False)
    return doc


def fetch(entry, got):
    a, p = entry["adapter"], entry.get("params", {})
    if a == "frankfurter":
        return S.fetch_frankfurter(p["base"], p["quote"])
    if a == "yahoo":
        return S.fetch_yahoo(p["symbol"])
    if a == "worldbank":
        return S.fetch_worldbank(p["country"], p["indicator"])
    if a == "freegold":
        return S.fetch_freegold(p.get("since", "1800-01-01"))
    if a == "fred":
        return S.fetch_fred(p["series_id"], os.environ["FRED_API_KEY"])
    if a == "derived":
        left, right = got.get(p["mul"]), got.get(p["by"])
        if not left or not right:
            raise S.FetchError("inputs for derived series missing")
        return S.multiply_by_fx(left, right)
    raise S.FetchError(f"unknown adapter {a}")


def manual_entries():
    path = os.path.join(MANUAL_DIR, "manual.json")
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as f:
        items = json.load(f)
    for it in items:
        it.setdefault("kind", "level")
        it.setdefault("freq", "M")
        it.setdefault("note", "")
        it["adapter"] = "manual"
    return items


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", nargs="*", help="series ids to refresh")
    args = ap.parse_args()
    os.makedirs(SERIES_DIR, exist_ok=True)

    entries = config.SERIES + manual_entries()
    # derived series must run after the series they depend on
    entries.sort(key=lambda e: e["adapter"] == "derived")

    status, docs, got = {}, {}, {}
    for e in entries:
        sid = e["id"]
        if args.only and sid not in args.only:
            old = read_existing(sid)
            if old:
                docs[sid] = old
                got[sid] = list(zip(old["d"], old["v"]))
            continue
        env = e.get("requires_env")
        if env and not os.environ.get(env):
            status[sid] = {"ok": False, "error": f"skipped: set {env}"}
            continue
        try:
            if e["adapter"] == "manual":
                path = os.path.join(MANUAL_DIR, e["file"])
                if not os.path.exists(path):
                    status[sid] = {"ok": False, "error": f"skipped: manual/{e['file']} not found"}
                    continue
                with open(path, encoding="utf-8") as f:
                    rows = S.parse_manual_csv(f.read())
            else:
                rows = fetch(e, got)
            if len(rows) < 10:
                raise S.FetchError(f"only {len(rows)} usable points")
            docs[sid] = write_series(e, rows)
            got[sid] = rows
            status[sid] = {"ok": True, "points": len(rows), "last": rows[-1][0]}
            print(f"ok    {sid:<22} {len(rows):>6} points  {rows[0][0]} .. {rows[-1][0]}")
        except Exception as ex:  # one bad series must not stop the rest
            old = read_existing(sid)
            if old:
                docs[sid] = old
                got[sid] = list(zip(old["d"], old["v"]))
            status[sid] = {"ok": False, "error": str(ex)[:300], "kept_previous": bool(old)}
            print(f"FAIL  {sid:<22} {ex}" + ("  (kept previous data)" if old else ""))
        time.sleep(0.4)  # be polite to free APIs

    catalog = []
    for e in entries:
        d = docs.get(e["id"])
        if not d:
            continue
        item = {k: d[k] for k in ("id", "name", "long_name", "category", "unit", "kind", "freq", "source", "source_url", "note")}
        item.update(start=d["d"][0], end=d["d"][-1], last=d["v"][-1], n=len(d["v"]), updated=d.get("updated", ""))
        item["spark"], item["chg1y"] = summary(list(zip(d["d"], d["v"])), d["kind"], d["freq"])
        catalog.append(item)

    with open(os.path.join(OUT, "catalog.json"), "w", encoding="utf-8") as f:
        json.dump({"generated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="minutes"), "series": catalog},
                  f, separators=(",", ":"), ensure_ascii=False)
    with open(os.path.join(OUT, "status.json"), "w", encoding="utf-8") as f:
        json.dump(status, f, indent=1)

    ok = sum(1 for s in status.values() if s.get("ok"))
    print(f"\n{ok} refreshed, {len(catalog)} in catalog, {len(status) - ok} failed or skipped")
    sys.exit(0 if catalog else 1)


if __name__ == "__main__":
    main()
