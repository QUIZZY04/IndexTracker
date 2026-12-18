import datetime as dt
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_data as B  # noqa: E402


class Summary(unittest.TestCase):
    def test_one_year_change_uses_last_point_on_or_before_a_year_earlier(self):
        rows = [(f"2024-{m:02d}-01", 100 + m) for m in range(1, 13)] + [("2025-01-01", 120)]
        spark, chg = B.summary(rows, "level", "D")
        self.assertEqual(spark[-1], 120)
        self.assertEqual(chg, round((120 / 101 - 1) * 100, 2))   # 2024-01-01 (=101) is the reference

    def test_spark_is_capped_and_keeps_last(self):
        start = dt.date(2024, 1, 1)
        rows = [((start + dt.timedelta(days=i)).isoformat(), 1 + i) for i in range(300)]
        spark, _ = B.summary(rows, "level", "D")
        self.assertLessEqual(len(spark), 40)
        self.assertEqual(spark[-1], 300)

    def test_rate_has_no_change_and_uses_last_ten_years(self):
        rows = [(f"{2000 + i}-01-01", float(i)) for i in range(25)]
        spark, chg = B.summary(rows, "rate", "A")
        self.assertIsNone(chg)
        self.assertEqual(spark, [float(i) for i in range(15, 25)])


if __name__ == "__main__":
    unittest.main()
