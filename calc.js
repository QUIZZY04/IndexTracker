/* Pure calculation helpers. No DOM, so they run in the browser and in Node tests. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Calc = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const DAY = 86400000;
  const toMs = (iso) => {
    const p = iso.split("-").map(Number);
    return Date.UTC(p[0], (p[1] || 1) - 1, p[2] || 1);
  };
  const toIso = (ms) => new Date(ms).toISOString().slice(0, 10);

  /** Index of the last date <= iso, or -1 when iso is before the first date. */
  function idxOnOrBefore(dates, iso) {
    let lo = 0, hi = dates.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (dates[mid] <= iso) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  /**
   * Resolve a From/To pair against one series.
   * From snaps to the latest point on or before it (or the first point if From is earlier than the data).
   * To snaps the same way (or the last point if To is later than the data).
   */
  function window(s, from, to) {
    const n = s.d.length;
    if (!n || from > to) return null;
    if (to < s.d[0] || from > s.d[n - 1]) return null;
    let i0 = idxOnOrBefore(s.d, from);
    const fromClamped = i0 < 0;
    if (fromClamped) i0 = 0;
    const i1 = idxOnOrBefore(s.d, to);
    if (i1 < i0) return null;
    return { i0, i1, fromClamped, toClamped: to > s.d[n - 1] };
  }

  /** Statistics for one series over [from, to]. */
  function stats(s, from, to, category) {
    const w = window(s, from, to);
    if (!w) return null;
    const { i0, i1 } = w;
    const out = {
      id: s.id, name: s.name, unit: s.unit, kind: s.kind,
      fromDate: s.d[i0], toDate: s.d[i1], points: i1 - i0 + 1,
      fromClamped: w.fromClamped, toClamped: w.toClamped,
    };
    const days = (toMs(s.d[i1]) - toMs(s.d[i0])) / DAY;
    out.years = days / 365.25;

    let hi = i0, lo = i0;
    for (let i = i0; i <= i1; i++) {
      if (s.v[i] > s.v[hi]) hi = i;
      if (s.v[i] < s.v[lo]) lo = i;
    }
    out.high = { v: s.v[hi], d: s.d[hi] };
    out.low = { v: s.v[lo], d: s.d[lo] };

    if (s.kind === "rate") {
      // The change between two dates is the compounded rates AFTER From up to and including To; this makes
      // cumulative inflation equal the change in the matching price index. If From is before the data starts,
      // the first rate is included.
      const k0 = w.fromClamped ? i0 : i0 + 1;
      if (k0 > i1) return null;
      let prod = 1, sum = 0, rh = k0, rl = k0;
      for (let i = k0; i <= i1; i++) {
        prod *= 1 + s.v[i] / 100; sum += s.v[i];
        if (s.v[i] > s.v[rh]) rh = i;
        if (s.v[i] < s.v[rl]) rl = i;
      }
      const n = i1 - k0 + 1;
      out.fromDate = s.d[k0];
      out.points = n;
      out.high = { v: s.v[rh], d: s.d[rh] };
      out.low = { v: s.v[rl], d: s.d[rl] };
      out.start = s.v[k0];
      out.end = s.v[i1];
      out.cumulative = (prod - 1) * 100;
      out.average = sum / n;
      out.annualised = s.freq === "A" ? (Math.pow(prod, 1 / n) - 1) * 100 : null;
      out.periods = n;
      out.pct = out.cumulative;
      out.cagr = out.annualised;
      out.change = out.end - out.start;
    } else {
      out.start = s.v[i0];
      out.end = s.v[i1];
      out.change = out.end - out.start;
      out.pct = out.start !== 0 ? (out.end / out.start - 1) * 100 : null;
      // CAGR is only meaningful over a year or more.
      out.cagr = out.years >= 1 && out.start > 0 && out.end > 0
        ? (Math.pow(out.end / out.start, 1 / out.years) - 1) * 100 : null;
      if (category === "Inflation & prices" && out.start > 0 && out.end > 0) {
        out.purchasingPower = (100 * out.start) / out.end;
      }
    }
    return out;
  }

  /** Points inside the window, optionally rebased so the first point = 100. */
  function seriesPoints(s, from, to, rebase) {
    const w = window(s, from, to);
    if (!w) return [];
    const base = s.v[w.i0];
    const k = rebase && base ? 100 / base : 1;
    const pts = [];
    for (let i = w.i0; i <= w.i1; i++) pts.push({ t: toMs(s.d[i]), d: s.d[i], v: s.v[i] * k, raw: s.v[i] });
    return pts;
  }

  /** Keep first, last, min and max of each bucket so spikes survive thinning. */
  function downsample(pts, max) {
    if (pts.length <= max) return pts;
    const buckets = Math.floor(max / 4);
    const size = pts.length / buckets;
    const keep = new Set([0, pts.length - 1]);
    for (let b = 0; b < buckets; b++) {
      const a = Math.floor(b * size), z = Math.min(pts.length, Math.floor((b + 1) * size));
      if (a >= z) continue;
      let mn = a, mx = a;
      for (let i = a; i < z; i++) {
        if (pts[i].v < pts[mn].v) mn = i;
        if (pts[i].v > pts[mx].v) mx = i;
      }
      keep.add(a); keep.add(z - 1); keep.add(mn); keep.add(mx);
    }
    return [...keep].sort((x, y) => x - y).map((i) => pts[i]);
  }

  /** Round-number ticks covering [min, max]. */
  function niceTicks(min, max, count) {
    count = count || 5;
    if (!(max > min)) { const p = Math.abs(min) || 1; min -= p * 0.5; max += p * 0.5; }
    const raw = (max - min) / Math.max(1, count);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const f = raw / mag;
    const step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * mag;
    const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(12));
    return { ticks, lo, hi, step };
  }

  /** Log-scale ticks (1, 2, 5 x 10^k) covering [min, max]. */
  function logTicks(min, max) {
    const ticks = [];
    for (let e = Math.floor(Math.log10(min)); e <= Math.ceil(Math.log10(max)); e++) {
      for (const m of [1, 2, 5]) {
        const v = m * Math.pow(10, e);
        if (v >= min * 0.999 && v <= max * 1.001) ticks.push(v);
      }
    }
    return ticks;
  }

  /** Year-aligned time ticks for a span of milliseconds. */
  function timeTicks(t0, t1, target) {
    const years = (t1 - t0) / (365.25 * DAY);
    const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200];
    if (years < 1.5) {
      // monthly ticks
      const out = [];
      const d = new Date(t0); d.setUTCDate(1);
      const stepM = years < 0.3 ? 1 : years < 0.8 ? 2 : 3;
      let cur = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
      if (cur < t0) cur = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + stepM, 1);
      while (cur <= t1) {
        out.push({ t: cur, label: new Date(cur).toLocaleString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" }) });
        const c = new Date(cur);
        cur = Date.UTC(c.getUTCFullYear(), c.getUTCMonth() + stepM, 1);
      }
      return out;
    }
    let step = steps.find((s) => years / s <= target) || 200;
    const startY = Math.ceil(new Date(t0).getUTCFullYear() / step) * step;
    const out = [];
    for (let y = startY; Date.UTC(y, 0, 1) <= t1; y += step) {
      if (Date.UTC(y, 0, 1) >= t0) out.push({ t: Date.UTC(y, 0, 1), label: String(y) });
    }
    return out;
  }

  /** Last value on or before iso for each series; used by tooltip and table. */
  function valueAt(s, iso) {
    const i = idxOnOrBefore(s.d, iso);
    return i < 0 ? null : { v: s.v[i], d: s.d[i] };
  }

  return { toMs, toIso, idxOnOrBefore, window, stats, seriesPoints, downsample, niceTicks, logTicks, timeTicks, valueAt };
});
