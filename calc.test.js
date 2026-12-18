// Run: node tests/calc.test.js
const assert = require("assert");
const C = require("./calc.js");

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

// --- level series: 2020-01-01 = 100 -> 2022-01-01 = 121 (exactly 2 years of 10% growth)
const lvl = { id: "x", name: "X", unit: "u", kind: "level", freq: "D",
  d: ["2020-01-01", "2020-06-01", "2021-01-01", "2021-06-01", "2022-01-01"], v: [100, 90, 110, 130, 121] };

let s = C.stats(lvl, "2020-01-01", "2022-01-01");
near(s.pct, 21); near(s.change, 21);
near(s.cagr, 10, 0.02);               // ~10%/yr (leap-day makes years 2.0007)
assert.deepStrictEqual([s.high.v, s.high.d, s.low.v, s.low.d], [130, "2021-06-01", 90, "2020-06-01"]);

// snapping: From between points uses the earlier point, To between points uses the earlier point
s = C.stats(lvl, "2020-03-15", "2021-03-15");
assert.strictEqual(s.fromDate, "2020-01-01"); assert.strictEqual(s.toDate, "2021-01-01");
// From before the data clamps and says so; To after the data clamps and says so
s = C.stats(lvl, "1990-01-01", "2030-01-01");
assert.ok(s.fromClamped && s.toClamped); assert.strictEqual(s.fromDate, "2020-01-01"); assert.strictEqual(s.toDate, "2022-01-01");
// window entirely outside the data, or reversed
assert.strictEqual(C.stats(lvl, "2023-01-01", "2024-01-01"), null);
assert.strictEqual(C.stats(lvl, "2010-01-01", "2011-01-01"), null);
assert.strictEqual(C.stats(lvl, "2022-01-01", "2020-01-01"), null);
// under a year: CAGR withheld
assert.strictEqual(C.stats(lvl, "2020-01-01", "2020-06-01").cagr, null);

// --- purchasing power only for the inflation category
const cpi = { id: "c", name: "CPI", unit: "idx", kind: "level", freq: "A", d: ["2010-01-01", "2020-01-01"], v: [100, 200] };
near(C.stats(cpi, "2010-01-01", "2020-01-01", "Inflation & prices").purchasingPower, 50);
assert.strictEqual(C.stats(cpi, "2010-01-01", "2020-01-01", "Forex").purchasingPower, undefined);

// --- rate series: 10%, 10%, 0% -> cumulative 21%
const rate = { id: "r", name: "R", unit: "%", kind: "rate", freq: "A",
  d: ["2019-01-01", "2020-01-01", "2021-01-01", "2022-01-01"], v: [5, 10, 10, 0] };
s = C.stats(rate, "2019-01-01", "2022-01-01");   // periods 2020, 2021, 2022 = 10%, 10%, 0%
near(s.cumulative, 21); near(s.average, 20 / 3); assert.strictEqual(s.periods, 3);
near(s.annualised, (Math.pow(1.21, 1 / 3) - 1) * 100);
assert.strictEqual(s.fromDate, "2020-01-01");

// rate windows: periods after From through To, so cumulative inflation == change in the matching index
s = C.stats(rate, "2020-06-01", "2022-01-01"); assert.strictEqual(s.periods, 2); assert.strictEqual(s.fromDate, "2021-01-01");
const idx = { id: "i", name: "I", unit: "idx", kind: "level", freq: "A", d: rate.d, v: [100, 110, 121, 121] };  // built from the same rates
near(C.stats(idx, "2019-01-01", "2022-01-01").pct, C.stats(rate, "2019-01-01", "2022-01-01").cumulative, 1e-9);
assert.strictEqual(C.stats(rate, "2022-01-01", "2023-01-01"), null);          // no period after From
const early = C.stats(rate, "1990-01-01", "2020-01-01");                      // From before data: first rate included
assert.strictEqual(early.periods, 2); assert.strictEqual(early.fromDate, "2019-01-01");

// --- rebase
let pts = C.seriesPoints(lvl, "2020-06-01", "2022-01-01", true);
near(pts[0].v, 100); near(pts[pts.length - 1].v, 121 / 90 * 100);

// --- downsample keeps the extremes
const big = Array.from({ length: 10000 }, (_, i) => ({ t: i, v: i === 4321 ? 1e6 : Math.sin(i / 50) }));
const small = C.downsample(big, 400);
assert.ok(small.length <= 1700 && small.length < big.length);
assert.ok(small.some((p) => p.v === 1e6), "spike must survive");
assert.strictEqual(small[0], big[0]); assert.strictEqual(small[small.length - 1], big[big.length - 1]);

// --- ticks
let t = C.niceTicks(3.2, 97, 5); assert.ok(t.lo <= 3.2 && t.hi >= 97); assert.deepStrictEqual(t.ticks.slice(0, 3), [0, 20, 40]);
t = C.niceTicks(5, 5, 5); assert.ok(t.ticks.length >= 2);
assert.deepStrictEqual(C.logTicks(90, 600), [100, 200, 500]);
const tt = C.timeTicks(C.toMs("2000-03-01"), C.toMs("2024-06-01"), 7);
assert.ok(tt.length >= 3 && tt.length <= 9, "year ticks: " + tt.map((x) => x.label));
assert.ok(C.timeTicks(C.toMs("2024-01-10"), C.toMs("2024-08-01"), 7).length >= 3);

console.log("calc tests passed");
