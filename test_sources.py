"""Parser tests against canned responses shaped like the documented APIs.

Run:  python -m unittest discover -s tests -v

These prove the parsing logic. They do NOT prove the live APIs still answer in
this shape - the first real GitHub Action run is that test (see README).
"""
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sources as S  # noqa: E402


class Parsers(unittest.TestCase):
    def test_frankfurter_v2_array(self):
        p = json.dumps([
            {"date": "2024-01-02", "base": "USD", "quote": "INR", "rate": 83.2},
            {"date": "2024-01-01", "base": "USD", "quote": "INR", "rate": 83.1},
            {"date": "2024-01-01", "base": "USD", "quote": "USD", "rate": 1},
        ])
        self.assertEqual(S.parse_frankfurter(p, "INR"), [("2024-01-01", 83.1), ("2024-01-02", 83.2)])

    def test_frankfurter_v1_shape(self):
        p = {"rates": {"2000-01-03": {"INR": 43.5}, "2000-01-04": {"INR": 43.6}}}
        self.assertEqual(len(S.parse_frankfurter(p, "INR")), 2)

    def test_worldbank(self):
        p = json.dumps([
            {"page": 1, "pages": 1, "total": 3},
            [
                {"date": "2025", "value": 233.06},
                {"date": "2024", "value": 227.6},
                {"date": "2023", "value": None},
            ],
        ])
        self.assertEqual(S.parse_worldbank(p), [("2024-01-01", 227.6), ("2025-01-01", 233.06)])

    def test_worldbank_error(self):
        with self.assertRaises(S.FetchError):
            S.parse_worldbank(json.dumps([{"message": [{"id": "120"}]}]))

    def test_yahoo_uses_exchange_offset_and_skips_nulls(self):
        # 2024-01-02 03:45 UTC = 09:15 IST -> still 2 Jan locally
        ts = 1704167100
        p = {"chart": {"result": [{
            "meta": {"gmtoffset": 19800},
            "timestamp": [ts, ts + 86400, ts + 2 * 86400],
            "indicators": {"quote": [{"close": [21700.123456, None, 21800.0]}]},
        }], "error": None}}
        self.assertEqual(S.parse_yahoo(p), [("2024-01-02", 21700.1235), ("2024-01-04", 21800.0)])

    def test_yahoo_error(self):
        with self.assertRaises(S.FetchError):
            S.parse_yahoo({"chart": {"result": None, "error": {"code": "Not Found"}}})

    def test_fred_skips_missing(self):
        p = {"observations": [{"date": "2020-01-01", "value": "100.5"}, {"date": "2020-02-01", "value": "."}]}
        self.assertEqual(S.parse_fred(p), [("2020-01-01", 100.5)])

    def test_freegold_filters_old_and_bad_rows(self):
        csv_text = "date,price,source\n1500-01-01,0.5,old\n1900-01-01,20.67,mw\n2024-05-01,2300,fut\n2024-05-02,,fut\n"
        self.assertEqual(S.parse_freegold(csv_text, "1800-01-01"), [("1900-01-01", 20.67), ("2024-05-01", 2300.0)])

    def test_manual_csv_date_formats(self):
        t = "date,value\n2020-04,121.5\n2020,100\n2020-05-15,x\n2020-06-01,123\n"
        self.assertEqual(S.parse_manual_csv(t), [("2020-01-01", 100.0), ("2020-04-01", 121.5), ("2020-06-01", 123.0)])

    def test_multiply_by_fx_uses_latest_rate_on_or_before(self):
        gold = [("2024-01-02", 2000), ("2024-01-03", 2010), ("2023-12-29", 1990)]
        gold.sort()
        fx = [("2024-01-01", 83.0), ("2024-01-03", 84.0)]
        self.assertEqual(
            S.multiply_by_fx(gold, fx),
            [("2024-01-02", 166000.0), ("2024-01-03", 168840.0)],  # 2023-12-29 has no earlier FX -> dropped
        )


if __name__ == "__main__":
    unittest.main()
