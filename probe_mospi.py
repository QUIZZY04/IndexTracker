"""One-off helper: see what India's official MoSPI API actually returns, so an adapter can be written for it.

MoSPI's API needs a free account on https://esankhyiki.mospi.gov.in (their user manual explains the signup).
Its manual says the login token lasts 15 minutes and, without a token, only 10 records come back.

    MOSPI_EMAIL=you@example.com MOSPI_PASSWORD=... python scripts/probe_mospi.py

It writes raw responses to scripts/_probe/ (git-ignored). Send me those files, or a few lines of them, and the
CPI (and WPI, with the endpoint path from MoSPI's WPI manual) adapter can be added to sources.py.
The password is read from the environment and never printed or saved.
"""
import json
import os
import sys
import urllib.error
import urllib.request

BASE = "https://api.mospi.gov.in"
OUT = os.path.join(os.path.dirname(__file__), "_probe")


def call(url, data=None, headers=None):
    req = urllib.request.Request(url, data=data, headers=headers or {}, method="POST" if data else "GET")
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace")


def main():
    email, pw = os.environ.get("MOSPI_EMAIL"), os.environ.get("MOSPI_PASSWORD")
    if not (email and pw):
        sys.exit("Set MOSPI_EMAIL and MOSPI_PASSWORD first.")
    os.makedirs(OUT, exist_ok=True)
    status, body = call(BASE + "/api/login", json.dumps({"email": email, "password": pw}).encode(),
                        {"Content-Type": "application/json"})
    print("login:", status)
    try:
        doc = json.loads(body)
    except ValueError:
        sys.exit("Login did not return JSON: " + body[:200])
    print("login response keys:", list(doc.keys()))
    token = next((v for k, v in doc.items() if k.lower() == "token"), None)
    if not token:
        sys.exit("No token in the login response.")

    tests = {
        "cpi_index": "/api/getCPIIndex?Series=Current_series_2012&Year=2024&Month=1,2,3&Format=JSON",
    }
    extra = os.environ.get("MOSPI_EXTRA_PATH")  # e.g. the WPI path copied from MoSPI's WPI manual
    if extra:
        tests["extra"] = extra
    for name, path in tests.items():
        for label, auth in (("plain", token), ("bearer", "Bearer " + token)):
            status, body = call(BASE + path, headers={"Authorization": auth})
            print(f"{name} [{label}]: HTTP {status}, {len(body)} bytes")
            if status == 200:
                with open(os.path.join(OUT, f"{name}.json"), "w", encoding="utf-8") as f:
                    f.write(body)
                break


if __name__ == "__main__":
    main()
