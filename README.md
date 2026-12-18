# Manual series

Any series without a free API can be added by hand.

1. Download the data from the official source (for India's WPI, the Office of the Economic Adviser).
2. Save it as a CSV with two columns, `date,value`. Dates can be `2024-03-01`, `2024-03` or `2024`:

   ```
   date,value
   2012-04,100.4
   2012-05,101.2
   ```
3. Put it in this folder with the file name given in `manual.json` (for the example entry: `wpi-in-all.csv`).
4. Commit. The next data run adds it to the site. Entries whose CSV is missing are skipped.

Add more entries to `manual.json` for other WPI groups, state CPI, and so on. Keep each base year as a separate
series: splicing two base years together needs a conversion factor, and a wrong one silently distorts the chart.
