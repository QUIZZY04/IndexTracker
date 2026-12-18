/* Index Tracker front end. Static: reads data/catalog.json and data/series/<id>.json. */
(function () {
  "use strict";
  const C = window.Calc;
  const $ = (q) => document.querySelector(q);
  const MAX_SERIES = 5;
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  /* ---------- tiny DOM helpers (all text goes through textContent) ---------- */
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const k in props || {}) {
      if (k === "class") e.className = props[k];
      else if (k === "text") e.textContent = props[k];
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), props[k]);
      else e.setAttribute(k, props[k]);
    }
    kids.flat().forEach((c) => c != null && e.append(c));
    return e;
  }
  const NS = "http://www.w3.org/2000/svg";
  function sv(tag, attrs, style) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs || {}) e.setAttribute(k, attrs[k]);
    if (style) Object.assign(e.style, style);
    return e;
  }

  /* ---------- formatting ---------- */
  function initialNumStyle() {
    try { const s = localStorage.getItem("indextracker.numfmt"); if (s === "in" || s === "intl") return s; } catch (e) { /* ignore */ }
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    return /Kolkata|Calcutta/.test(tz) ? "in" : "intl";
  }
  let NUMSTYLE = initialNumStyle();
  const numLocale = () => (NUMSTYLE === "in" ? "en-IN" : "en-US");
  const nf = {};
  function num(v, d) {
    if (v == null || !isFinite(v)) return "n/a";
    const key = NUMSTYLE + d;
    nf[key] = nf[key] || new Intl.NumberFormat(numLocale(), { minimumFractionDigits: d, maximumFractionDigits: d });
    return nf[key].format(v);
  }
  function digitsFor(v) {
    const a = Math.abs(v);
    return a >= 100 ? 2 : a >= 10 ? 3 : a >= 1 ? 4 : 5;
  }
  const fmt = (v) => (v == null ? "n/a" : num(v, digitsFor(v)));
  const sign = (v) => (v > 0 ? "+" : v < 0 ? "\u2212" : "");
  const fmtSigned = (v) => (v == null ? "n/a" : sign(v) + num(Math.abs(v), digitsFor(v)));
  const fmtPct = (v, d = 2) => (v == null ? "n/a" : sign(v) + num(Math.abs(v), d) + "%");
  function fmtDate(iso, freq) {
    const [y, m, d] = iso.split("-").map(Number);
    if (freq === "A") return String(y);
    if (freq === "M") return `${MONTHS[m - 1]} ${y}`;
    return `${d} ${MONTHS[m - 1]} ${y}`;
  }

  /* ---------- state ---------- */
  let catalog = [], byId = {}, catalogMeta = {};
  const docCache = new Map();
  const state = { sel: [], from: "", to: "", rebase: false, log: false, range: "" };
  let renderToken = 0;
  let current = null; // last computed view, used by the chart resizer, table and CSV

  const notice = (msg) => {
    const n = $("#notice");
    n.textContent = msg;
    n.hidden = !msg;
    clearTimeout(notice.t);
    if (msg) notice.t = setTimeout(() => (n.hidden = true), 7000);
  };

  async function getDoc(id) {
    if (docCache.has(id)) return docCache.get(id);
    const res = await fetch(`data/series/${encodeURIComponent(id)}.json`);
    if (!res.ok) throw new Error(`Could not load ${id} (HTTP ${res.status})`);
    const doc = await res.json();
    docCache.set(id, doc);
    return doc;
  }

  /* ---------- URL hash ---------- */
  function writeHash() {
    const p = new URLSearchParams();
    p.set("s", state.sel.map((x) => x.id).join(","));
    p.set("from", state.from);
    p.set("to", state.to);
    if (state.rebase) p.set("r", "1");
    if (state.log) p.set("l", "1");
    try { history.replaceState(null, "", "#" + p.toString()); } catch (e) { /* file:// etc. */ }
  }
  function readHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    const ids = (p.get("s") || "").split(",").filter((id) => byId[id]);
    if (!ids.length) return false;
    applyView({ s: ids, from: p.get("from"), to: p.get("to"), r: p.get("r") === "1", l: p.get("l") === "1" });
    return true;
  }
  function applyView(v) {
    state.sel = [];
    (v.s || []).filter((id) => byId[id]).slice(0, MAX_SERIES).forEach((id) => state.sel.push({ id, slot: freeSlot() }));
    state.from = v.from || state.from;
    state.to = v.to || state.to;
    state.rebase = !!v.r;
    state.log = !!v.l;
    state.range = "";
  }
  const freeSlot = () => {
    for (let i = 1; i <= MAX_SERIES; i++) if (!state.sel.some((x) => x.slot === i)) return i;
    return MAX_SERIES;
  };

  /* ---------- catalog and controls ---------- */
  async function loadCatalog() {
    let res;
    try { res = await fetch("data/catalog.json", { cache: "no-cache" }); } catch (e) { res = null; }
    if (!res || !res.ok) {
      $("#list").replaceChildren(h("li", { class: "empty-list", text: "No data yet." }));
      $("#summary").replaceChildren(h("div", { class: "panel empty",
        text: "No data files found. Run the “Update data and deploy” workflow once (see README), or run make_demo_data.py to preview with synthetic data." }));
      return false;
    }
    const doc = await res.json();
    catalogMeta = doc;
    catalog = doc.series;
    byId = Object.fromEntries(catalog.map((s) => [s.id, s]));
    $("#demo-banner").hidden = !doc.demo;
    $("#generated").textContent = "Data last refreshed " + (doc.generated || "").replace("T", " ").slice(0, 16) + " UTC.";
    maxEnd = catalog.reduce((m, s) => (s.end > m ? s.end : m), "0000");
    initBrowse();
    return true;
  }

  /* ---------- picker, latest readings, examples ---------- */
  const TABS = [["all", "All"], ["Forex", "Forex"], ["Stock indexes", "Stocks"], ["Metals & commodities", "Metals"], ["Inflation & prices", "Inflation"]];
  const pick = { tab: "all", q: "" };
  let maxEnd = "";
  const EXAMPLES = [
    { label: "Rupee against the dollar, 10 years", ids: ["fx-usd-inr"], range: "10" },
    { label: "Nifty 50 against gold, 5 years", ids: ["stk-nsei", "met-gold-fut"], range: "5" },
    { label: "India\u2019s inflation since 1990", ids: ["cpi-rate-in"], range: "max", from: "1990-01-01" },
    { label: "Gold since 1900", ids: ["met-gold-long"], range: "max", from: "1900-01-01" },
  ];

  function staleCut() {
    const d = new Date(C.toMs(maxEnd));
    d.setUTCDate(d.getUTCDate() - 120);
    return C.toIso(d.getTime());
  }
  function sparkSvg(vals, w, hh) {
    const svg = sv("svg", { class: "spark", width: w, height: hh, viewBox: `0 0 ${w} ${hh}`, "aria-hidden": "true" });
    if (!vals || vals.length < 2) return svg;
    const mn = Math.min(...vals), mx = Math.max(...vals), pad = 3;
    const X = (i) => pad + (i / (vals.length - 1)) * (w - 2 * pad);
    const Y = (v) => (mx === mn ? hh / 2 : pad + (1 - (v - mn) / (mx - mn)) * (hh - 2 * pad));
    svg.append(sv("path", { d: vals.map((v, i) => (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(v).toFixed(1)).join("") }));
    svg.append(sv("circle", { cx: X(vals.length - 1), cy: Y(vals[vals.length - 1]), r: 3 }));
    return svg;
  }
  const CATKEY = { "Forex": "fx", "Stock indexes": "stk", "Metals & commodities": "met", "Inflation & prices": "inf" };
  const ck = (c) => CATKEY[c] || "all";
  function subOf(s) {
    if (s.category === "Stock indexes") { const m = /\(([^)]+)\)$/.exec(s.long_name || ""); if (m) return m[1]; }
    return s.kind === "rate" ? "annual rate" : s.unit;
  }
  function readout(s) {
    if (s.kind === "rate") {
      const v = (s.last < 0 ? "\u2212" : "") + num(Math.abs(s.last), 1) + "%";
      return { val: v, chg: s.end < staleCut() ? `to ${fmtDate(s.end, s.freq)}` : `in ${fmtDate(s.end, "A")}` };
    }
    let chg = "", dir = "";
    if (s.end < staleCut()) chg = `to ${fmtDate(s.end, s.freq)}`;
    else if (s.chg1y != null) { dir = s.chg1y >= 0 ? "up" : "down"; chg = `${s.chg1y >= 0 ? "\u25b2" : "\u25bc"} ${num(Math.abs(s.chg1y), 1)}% in 1Y`; }
    return { val: fmt(s.last), chg, dir };
  }
  function makeRow(s, cls, w, hh) {
    const r = readout(s);
    const btn = h("button", { class: cls, type: "button", "data-id": s.id, "data-cat": ck(s.category), "aria-pressed": "false", onclick: () => toggleSeries(s.id) },
      h("div", {}, h("div", { class: "nm", text: s.name }), h("div", { class: "sub", text: subOf(s) })),
      sparkSvg(s.spark, w, hh),
      h("div", { class: "num" }, h("div", { class: "val", text: r.val }), h("div", { class: "chg" + (r.dir ? " " + r.dir : ""), text: r.chg })));
    return h("li", {}, btn);
  }
  function renderTabs() {
    $("#tabs").replaceChildren(...TABS.map(([key, label]) => {
      const n = key === "all" ? catalog.length : catalog.filter((s) => s.category === key).length;
      return h("button", { class: "tab", type: "button", "data-cat": ck(key), "aria-pressed": String(pick.tab === key),
        onclick: () => { pick.tab = key; renderTabs(); renderList(); } }, label, h("span", { class: "n", text: String(n) }));
    }));
  }
  function renderList() {
    const q = pick.q.trim().toLowerCase();
    const items = catalog.filter((s) => (pick.tab === "all" || s.category === pick.tab) &&
      (!q || `${s.name} ${s.long_name || ""} ${s.category} ${s.unit}`.toLowerCase().includes(q)));
    const out = [];
    if (!items.length) out.push(h("li", { class: "empty-list", text: `No index matches \u201c${pick.q}\u201d.` }));
    else if (pick.tab === "all") {
      [...new Set(catalog.map((s) => s.category))].forEach((c) => {
        const g = items.filter((s) => s.category === c);
        if (g.length) { out.push(h("li", {}, h("div", { class: "grp", "data-cat": ck(c), text: c }))); g.forEach((s) => out.push(makeRow(s, "row", 72, 26))); }
      });
    } else items.forEach((s) => out.push(makeRow(s, "row", 72, 26)));
    $("#list").replaceChildren(...out);
    updatePicker();
  }
  function updatePicker() {
    document.querySelectorAll("[data-id]").forEach((b) => {
      const x = state.sel.find((y) => y.id === b.dataset.id);
      b.setAttribute("aria-pressed", String(!!x));
      if (x) b.style.setProperty("--c", `var(--s${x.slot})`); else b.style.removeProperty("--c");
    });
  }
  function renderFeatured() {
    let ids = ["fx-usd-inr", "stk-nsei", "met-gold-fut"].filter((id) => byId[id]);
    for (const c of [...new Set(catalog.map((s) => s.category))]) {
      if (ids.length >= 3) break;
      const s = catalog.find((x) => x.category === c && !ids.includes(x.id));
      if (s) ids.push(s.id);
    }
    $("#featured").replaceChildren(...ids.map((id) => makeRow(byId[id], "feat", 96, 32)));
    document.querySelectorAll("#featured [data-id]").forEach((b) => {
      const id = b.dataset.id;
      b.onclick = () => setSelection([id], "10");
    });
  }
  function renderExamples() {
    const ok = EXAMPLES.filter((e) => e.ids.every((id) => byId[id]));
    $("#examples").replaceChildren(...ok.map((e) => h("button", { class: "ex", type: "button", "data-cat": ck(byId[e.ids[0]].category), onclick: () => setSelection(e.ids, e.range, e.from) }, e.label)));
  }
  function setSelection(ids, range, from) {
    state.sel = [];
    ids.forEach((id) => state.sel.push({ id, slot: freeSlot() }));
    state.rebase = ids.length > 1 && byId[ids[0]].kind === "level";
    state.log = false;
    applyRange(range);
    if (from) { state.from = from; state.range = ""; }
    render();
    $("#results").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function initBrowse() {
    const minYear = catalog.reduce((m, s) => (s.start < m ? s.start : m), "9999").slice(0, 4);
    $("#lede").textContent = `${catalog.length} indexes across forex, stocks, metals and inflation, with history back to ${minYear}.`;
    renderTabs(); renderList(); renderFeatured(); renderExamples();
    renderNumBtn();
  }
  function renderNumBtn() {
    $("#numfmt").replaceChildren(h("span", { class: "lbl-long", text: "Numbers: " }), NUMSTYLE === "in" ? "1,00,000" : "100,000");
    $("#numfmt").setAttribute("aria-label", "Number grouping style. Currently " + (NUMSTYLE === "in" ? "Indian, 1,00,000" : "international, 100,000") + ". Activate to switch.");
  }

  function latestEnd() {
    const src = state.sel.length ? state.sel.map((x) => byId[x.id]) : catalog;
    return src.reduce((m, s) => (s.end > m ? s.end : m), "0000");
  }
  function earliestStart() {
    const src = state.sel.length ? state.sel.map((x) => byId[x.id]) : catalog;
    return src.reduce((m, s) => (s.start < m ? s.start : m), "9999");
  }
  function applyRange(r) {
    const end = latestEnd();
    state.to = end;
    if (r === "max") state.from = earliestStart();
    else if (r === "ytd") state.from = `${end.slice(0, 4)}-01-01`;
    else {
      const d = new Date(C.toMs(end));
      d.setUTCFullYear(d.getUTCFullYear() - Number(r));
      state.from = C.toIso(d.getTime());
    }
    state.range = r;
  }

  function addSeries(id) {
    if (!id || !byId[id]) return;
    if (state.sel.some((x) => x.id === id)) return notice("That index is already selected.");
    if (state.sel.length >= MAX_SERIES) return notice(`You can compare up to ${MAX_SERIES} at a time. Remove one first.`);
    const kind = byId[id].kind;
    if (state.sel.length && byId[state.sel[0].id].kind !== kind) {
      state.sel = [];
      notice("Percentage rates (like inflation %) and index levels can't share one axis, so the previous selection was replaced.");
    }
    state.sel.push({ id, slot: freeSlot() });
    if (state.sel.length === 2 && kind === "level") state.rebase = true;
    if (state.sel.length === 1 && !state.from) applyRange("10");
    if (state.range) applyRange(state.range);
    render();
  }
  function toggleSeries(id) {
    if (state.sel.some((x) => x.id === id)) removeSeries(id); else addSeries(id);
  }
  function removeSeries(id) {
    state.sel = state.sel.filter((x) => x.id !== id);
    if (state.range) applyRange(state.range);
    render();
  }

  function syncControls() {
    $("#from").value = state.from;
    $("#to").value = state.to;
    $("#from").min = $("#to").min = earliestStart();
    $("#from").max = $("#to").max = latestEnd();
    document.querySelectorAll("[data-range]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.range === state.range)));
    const isRate = state.sel.length && byId[state.sel[0].id].kind === "rate";
    const rb = $("#rebase"), lg = $("#log");
    rb.checked = state.rebase && !isRate;
    rb.disabled = isRate;
    lg.checked = state.log && !isRate;
    lg.disabled = isRate;
    updatePicker();
  }

  function renderChips() {
    const box = $("#chips");
    const chips = state.sel.map((x) => {
      const s = byId[x.id];
      return h("button", { class: "chip", type: "button", "aria-label": `Remove ${s.name}`, onclick: () => removeSeries(x.id) },
        h("span", { class: "dot", style: `background:var(--s${x.slot})` }), s.name, h("span", { class: "x", "aria-hidden": "true", text: "\u00d7" }));
    });
    box.replaceChildren(...(chips.length ? chips : [h("span", { class: "hint", text: "Choose up to five indexes from the list." })]));
    updateJump();
  }
  let resultsInView = false;
  function updateJump() {
    const j = $("#jump");
    j.hidden = !state.sel.length || resultsInView;
    j.textContent = `View results (${state.sel.length})`;
  }

  /* ---------- summary ---------- */
  function tile(k, v, d) {
    return h("div", { class: "tile" }, h("div", { class: "k", text: k }), h("div", { class: "v", text: v }), d ? h("div", { class: "d", text: d }) : null);
  }
  function renderSummary(stats, docs, slots) {
    const box = $("#summary");
    if (stats.length === 1) {
      const s = stats[0], doc = docs[0], f = doc.freq;
      const isRate = s.kind === "rate";
      const arrow = s.pct == null ? "" : s.pct >= 0 ? "\u25b2" : "\u25bc";
      const tiles = isRate ? [
        tile("First rate", fmtPct(s.start), fmtDate(s.fromDate, f)),
        tile("Last rate", fmtPct(s.end), fmtDate(s.toDate, f)),
        tile("Average per year", fmtPct(s.average)),
        tile("Annualised (compound)", fmtPct(s.annualised)),
        tile("Highest", fmtPct(s.high.v), fmtDate(s.high.d, f)),
        tile("Lowest", fmtPct(s.low.v), fmtDate(s.low.d, f)),
      ] : [
        tile("Start", fmt(s.start), fmtDate(s.fromDate, f)),
        tile("End", fmt(s.end), fmtDate(s.toDate, f)),
        tile("Change", fmtSigned(s.change), s.unit),
        tile("Per year (CAGR)", s.cagr == null ? "n/a" : fmtPct(s.cagr), s.cagr == null ? "needs at least 1 year" : "compound annual growth"),
        tile("Highest", fmt(s.high.v), fmtDate(s.high.d, f)),
        tile("Lowest", fmt(s.low.v), fmtDate(s.low.d, f)),
        s.purchasingPower != null ? tile("Buying power", num(s.purchasingPower, 2), "what 100 at the start buys by the end") : null,
      ];
      const heroSub = isRate
        ? `Compounded over ${s.periods} period${s.periods === 1 ? "" : "s"}, ${fmtDate(s.fromDate, f)} to ${fmtDate(s.toDate, f)}`
        : `${fmtDate(s.fromDate, f)} to ${fmtDate(s.toDate, f)}`;
      box.replaceChildren(h("div", { class: "panel hero-card", "data-cat": ck(doc.category) },
        h("div", {},
          h("div", { class: "figure", "data-dir": s.pct == null ? "" : s.pct >= 0 ? "up" : "down" }, arrow ? h("span", { class: "arrow", "aria-hidden": "true", text: arrow }) : null, s.pct == null ? "n/a" : fmtPct(s.pct, 2)),
          h("div", { class: "fig-sub", text: heroSub }),
          h("div", { class: "fig-name" }, h("span", { class: "dot", style: `background:var(--s${slots[0]})` }), doc.name)),
        h("div", { class: "tiles" }, tiles)));
      return;
    }
    const isRate = stats[0].kind === "rate";
    const head = isRate
      ? ["Series", "First", "Last", "Cumulative", "Average / yr", "Annualised", "Highest", "Lowest"]
      : ["Series", "Start", "End", "Change", "% change", "Per year", "Highest", "Lowest"];
    const rows = stats.map((s, i) => {
      const cells = isRate
        ? [fmtPct(s.start), fmtPct(s.end), fmtPct(s.cumulative), fmtPct(s.average), fmtPct(s.annualised), fmtPct(s.high.v), fmtPct(s.low.v)]
        : [fmt(s.start), fmt(s.end), fmtSigned(s.change), fmtPct(s.pct), s.cagr == null ? "n/a" : fmtPct(s.cagr), fmt(s.high.v), fmt(s.low.v)];
      return h("tr", {}, h("td", {}, h("span", { class: "dot", style: `background:var(--s${slots[i]})` }), docs[i].name), cells.map((c) => h("td", { text: c })));
    });
    box.replaceChildren(h("div", { class: "panel cmp-wrap" },
      h("table", { class: "cmp" }, h("thead", {}, h("tr", {}, head.map((t) => h("th", { scope: "col", text: t })))), h("tbody", {}, rows))));
  }

  /* ---------- chart ---------- */
  function drawChart() {
    const svg = $("#chart"), wrap = $("#chart-wrap"), tip = $("#tip");
    svg.replaceChildren();
    tip.hidden = true;
    if (!current || !current.series.length) return;
    const W = Math.max(280, wrap.clientWidth), Hh = svg.getBoundingClientRect().height || 380;
    svg.setAttribute("viewBox", `0 0 ${W} ${Hh}`);
    const small = W < 520;
    const m = { l: small ? 46 : 60, r: small ? 58 : 72, t: 12, b: 30 };
    const pw = W - m.l - m.r, ph = Hh - m.t - m.b;
    const list = current.series;
    const drawn = list.map((s) => C.downsample(s.pts, 1600));

    let t0 = Infinity, t1 = -Infinity, vmin = Infinity, vmax = -Infinity;
    drawn.forEach((pts) => pts.forEach((p) => {
      if (p.t < t0) t0 = p.t; if (p.t > t1) t1 = p.t;
      if (p.v < vmin) vmin = p.v; if (p.v > vmax) vmax = p.v;
    }));
    if (t1 === t0) t1 = t0 + 86400000;
    const isRate = list[0].doc.kind === "rate";
    const useLog = state.log && !isRate && vmin > 0;
    let yTicks, y0, y1;
    if (useLog) {
      y0 = Math.log(vmin * 0.96); y1 = Math.log(vmax * 1.04);
      yTicks = C.logTicks(Math.exp(y0), Math.exp(y1));
      if (yTicks.length < 2) yTicks = [vmin, vmax];
    } else {
      const pad = (vmax - vmin) * 0.05 || Math.abs(vmax) * 0.05 || 1;
      const nt = C.niceTicks(vmin - pad, vmax + pad, 5);
      yTicks = nt.ticks; y0 = nt.lo; y1 = nt.hi;
    }
    const sx = (t) => m.l + ((t - t0) / (t1 - t0)) * pw;
    const sy = (v) => m.t + ph - (((useLog ? Math.log(v) : v) - y0) / (y1 - y0)) * ph;
    const trim = new Intl.NumberFormat(numLocale(), { maximumFractionDigits: 2 });
    const yLabel = (v) => (Math.abs(v) >= 10000 ? trim.format(v / 1000) + "K" : Math.abs(v) >= 1000 ? num(v, 0) : trim.format(v));

    const g = sv("g", { class: "axis" });
    yTicks.forEach((v) => {
      const y = sy(v);
      if (y < m.t - 1 || y > m.t + ph + 1) return;
      g.append(sv("line", { x1: m.l, x2: W - m.r, y1: y, y2: y, "stroke-width": 1 }, { stroke: "var(--grid)" }));
      const tx = sv("text", { x: m.l - 8, y: y + 4, "text-anchor": "end" });
      tx.textContent = isRate ? trim.format(v) + "%" : yLabel(v);
      g.append(tx);
    });
    C.timeTicks(t0, t1, Math.max(3, Math.floor(pw / 90))).forEach((tk) => {
      const x = sx(tk.t);
      g.append(sv("line", { x1: x, x2: x, y1: m.t + ph, y2: m.t + ph + 4 }, { stroke: "var(--axis)" }));
      const tx = sv("text", { x, y: m.t + ph + 18, "text-anchor": "middle" });
      tx.textContent = tk.label;
      g.append(tx);
    });
    g.append(sv("line", { x1: m.l, x2: W - m.r, y1: m.t + ph, y2: m.t + ph }, { stroke: "var(--axis)" }));
    svg.append(g);

    // reference line: start = 100 when rebased, zero for rates
    const ref = state.rebase && !isRate ? 100 : isRate ? 0 : null;
    if (ref != null && ref >= (useLog ? Math.exp(y0) : y0) && ref <= (useLog ? Math.exp(y1) : y1)) {
      svg.append(sv("line", { x1: m.l, x2: W - m.r, y1: sy(ref), y2: sy(ref), "stroke-width": 1.5, "stroke-dasharray": "6 4" }, { stroke: "var(--ink-2)" }));
    }

    list.forEach((s, i) => {
      const pts = drawn[i];
      const d = pts.map((p, k) => (k ? "L" : "M") + sx(p.t).toFixed(1) + " " + sy(p.v).toFixed(1)).join("");
      if (list.length === 1) {
        const bottom = m.t + ph;
        svg.append(sv("path", { d: d + `L${sx(pts[pts.length - 1].t).toFixed(1)} ${bottom}L${sx(pts[0].t).toFixed(1)} ${bottom}Z` },
          { fill: `var(--s${s.slot})`, fillOpacity: "0.10", stroke: "none" }));
      }
      svg.append(sv("path", { d, fill: "none", "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }, { stroke: `var(--s${s.slot})` }));
      if (pts.length <= 40) pts.forEach((p) =>
        svg.append(sv("circle", { cx: sx(p.t), cy: sy(p.v), r: 4, "stroke-width": 2 }, { fill: `var(--s${s.slot})`, stroke: "var(--card)" })));
    });

    // end dots + end values (shown only when they don't collide)
    const ends = list.map((s, i) => ({ s, p: drawn[i][drawn[i].length - 1] }));
    const ys = ends.map((e) => sy(e.p.v)).sort((a, b) => a - b);
    const canLabel = ys.every((y, i) => i === 0 || y - ys[i - 1] >= 14);
    ends.forEach(({ s, p }) => {
      svg.append(sv("circle", { cx: sx(p.t), cy: sy(p.v), r: 4.5, "stroke-width": 2 }, { fill: `var(--s${s.slot})`, stroke: "var(--card)" }));
      if (canLabel) {
        const tx = sv("text", { x: sx(p.t) + 10, y: sy(p.v) + 4 }, { fill: "var(--ink)", fontSize: "12px", fontWeight: "600" });
        tx.textContent = isRate ? fmtPct(p.raw, 1) : state.rebase ? num(p.v, 1) : fmt(p.v);
        svg.append(tx);
      }
    });

    // hover layer
    const hair = sv("line", { y1: m.t, y2: m.t + ph, "stroke-width": 1 }, { stroke: "var(--ink-2)", display: "none" });
    const dots = list.map((s) => sv("circle", { r: 4.5, "stroke-width": 2 }, { fill: `var(--s${s.slot})`, stroke: "var(--card)", display: "none" }));
    svg.append(hair, ...dots);
    const overlay = sv("rect", { x: m.l, y: m.t, width: pw, height: ph, fill: "transparent" });
    svg.append(overlay);

    const refDates = current.refDates, refT = refDates.map(C.toMs);
    const nearest = (t) => {
      let lo = 0, hi = refT.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (refT[mid] < t) lo = mid + 1; else hi = mid; }
      return lo > 0 && t - refT[lo - 1] < refT[lo] - t ? lo - 1 : lo;
    };
    const ptAt = (pts, t) => {
      let lo = 0, hi = pts.length - 1, ans = -1;
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (pts[mid].t <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
      return ans < 0 ? null : pts[ans];
    };
    let hoverIdx = -1;
    function show(i) {
      hoverIdx = Math.max(0, Math.min(refT.length - 1, i));
      const t = refT[hoverIdx], x = sx(t);
      hair.setAttribute("x1", x); hair.setAttribute("x2", x); hair.style.display = "";
      const rows = [];
      list.forEach((s, k) => {
        const p = ptAt(s.pts, t);
        if (p) { dots[k].setAttribute("cx", x); dots[k].setAttribute("cy", sy(p.v)); dots[k].style.display = ""; }
        else dots[k].style.display = "none";
        const val = !p ? "\u2014" : isRate ? fmtPct(p.raw) : state.rebase ? num(p.v, 2) : fmt(p.v);
        rows.push(h("div", { class: "tr" },
          h("span", { class: "tk", style: `background:var(--s${s.slot})` }), h("span", { class: "tv", text: val }),
          h("span", { class: "tn", text: s.doc.name + (p && state.rebase && !isRate ? ` (${fmt(p.raw)})` : "") })));
      });
      tip.replaceChildren(h("div", { class: "th", text: fmtDate(refDates[hoverIdx], current.refFreq) }), ...rows);
      tip.hidden = false;
      const tw = tip.offsetWidth;
      let left = x + 14;
      if (left + tw > W - 4) left = x - tw - 14;
      tip.style.left = Math.max(4, left) + "px";
      tip.style.top = m.t + 6 + "px";
    }
    function hide() {
      hair.style.display = "none"; dots.forEach((d) => (d.style.display = "none")); tip.hidden = true; hoverIdx = -1;
    }
    overlay.addEventListener("pointermove", (ev) => {
      const r = svg.getBoundingClientRect();
      show(nearest(t0 + ((ev.clientX - r.left - m.l) / pw) * (t1 - t0)));
    });
    overlay.addEventListener("pointerleave", hide);
    svg.onkeydown = (ev) => {
      const step = ev.shiftKey ? 20 : 1;
      if (ev.key === "ArrowRight") show((hoverIdx < 0 ? 0 : hoverIdx) + step);
      else if (ev.key === "ArrowLeft") show((hoverIdx < 0 ? refT.length - 1 : hoverIdx) - step);
      else if (ev.key === "Home") show(0);
      else if (ev.key === "End") show(refT.length - 1);
      else if (ev.key === "Escape") hide();
      else return;
      ev.preventDefault();
    };
    svg.onblur = hide;
  }

  function renderLegend() {
    const box = $("#legend");
    const list = current.series;
    if (list.length === 1) {
      const d = list[0].doc;
      box.replaceChildren(h("span", { class: "ttl", text: d.long_name || d.name }), h("span", { text: d.unit }));
    } else {
      box.replaceChildren(...list.map((s) => h("span", {}, h("span", { class: "key", style: `background:var(--s${s.slot})` }), s.doc.name)));
    }
  }

  /* ---------- table + csv ---------- */
  let tableRows = [], shown = 0;
  function buildRows() {
    const { series, refDates } = current;
    tableRows = refDates.map((d) => ({ d, vals: series.map((s) => { const r = C.valueAt(s.doc, d); return r && r.d >= s.doc.d[s.i0] ? r.v : null; }) }));
  }
  function renderTable() {
    const t = $("#table");
    t.replaceChildren();
    if (!current) return;
    buildRows();
    t.append(h("thead", {}, h("tr", {}, h("th", { scope: "col", text: "Date" }), current.series.map((s) => h("th", { scope: "col", text: `${s.doc.name} (${s.doc.unit})` })))), h("tbody"));
    shown = 0;
    moreRows();
    $("#table-note").textContent = `${tableRows.length.toLocaleString(numLocale())} rows. Where a series has no reading on a date, its latest earlier value is shown.`;
  }
  function moreRows() {
    const body = $("#table tbody");
    const f = current.refFreq;
    const end = tableRows.length - shown, start = Math.max(0, end - 100);
    for (let i = end - 1; i >= start; i--) {
      const r = tableRows[i];
      body.append(h("tr", {}, h("td", { text: fmtDate(r.d, f) }), r.vals.map((v) => h("td", { text: v == null ? "\u2014" : current.series[0].doc.kind === "rate" ? fmtPct(v) : fmt(v) }))));
    }
    shown += end - start;
    $("#more").hidden = shown >= tableRows.length;
  }
  function csvText() {
    buildRows();
    const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
    const lines = [["date", ...current.series.map((s) => q(`${s.doc.name} (${s.doc.unit})`))].join(",")];
    tableRows.forEach((r) => lines.push([r.d, ...r.vals.map((v) => (v == null ? "" : v))].join(",")));
    return lines.join("\n") + "\n";
  }
  function downloadCsv() {
    if (!current) return;
    const blob = new Blob([csvText()], { type: "text/csv" });
    const a = h("a", { href: URL.createObjectURL(blob), download: `index-tracker-${current.from}-to-${current.to}.csv` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  async function copyCsv() {
    if (!current) return;
    try { await navigator.clipboard.writeText(csvText()); notice("CSV copied. Paste it into a spreadsheet."); }
    catch (e) { notice("Copying was blocked in this window. Use Download CSV instead."); }
  }

  /* ---------- sources footer ---------- */
  function renderSources(docs) {
    $("#sources").replaceChildren(...docs.map((d) => h("p", { class: "src" },
      h("strong", { text: d.name }), ": ",
      /^https:\/\//.test(d.source_url || "") ? h("a", { href: d.source_url, target: "_blank", rel: "noopener", text: d.source }) : d.source,
      d.updated ? `. Updated ${d.updated.replace("T", " ").replace("Z", " UTC")}` : "",
      d.note ? `. ${d.note}` : "")));
  }

  /* ---------- main render ---------- */
  async function render() {
    const token = ++renderToken;
    writeHash();
    renderChips();
    syncControls();
    const summary = $("#summary"), note = $("#chart-note");
    if (!state.sel.length) {
      current = null;
      summary.replaceChildren(h("div", { class: "panel empty", text: "Pick an index above to see how it moved between two dates." }));
      $("#chart").replaceChildren(); $("#legend").replaceChildren(); note.textContent = ""; $("#sources").replaceChildren();
      $("#table").replaceChildren(); $("#more").hidden = true;
      return;
    }
    let docs;
    try { docs = await Promise.all(state.sel.map((x) => getDoc(x.id))); }
    catch (e) { summary.replaceChildren(h("div", { class: "panel empty", text: String(e.message || e) })); return; }
    if (token !== renderToken) return;

    if (!state.from || !state.to || state.from > state.to) {
      summary.replaceChildren(h("div", { class: "panel empty", text: "Choose a From date that is before the To date." }));
      return;
    }
    // several series are only comparable over the dates they all cover
    let from = state.from, to = state.to;
    const notes = [];
    if (docs.length > 1) {
      const cf = docs.reduce((m, d) => (d.d[0] > m ? d.d[0] : m), "0000");
      const ct = docs.reduce((m, d) => (d.d[d.d.length - 1] < m ? d.d[d.d.length - 1] : m), "9999");
      if (cf > from) { from = cf; notes.push(`Compared from ${fmtDate(cf, "D")}, the first date every selected index has data.`); }
      if (ct < to) { to = ct; notes.push(`Compared up to ${fmtDate(ct, "D")}, the last date every selected index has data.`); }
    }
    const stats = docs.map((d) => C.stats(d, from, to, d.category));
    if (stats.some((s) => !s)) {
      current = null;
      summary.replaceChildren(h("div", { class: "panel empty", text: "No data for the selected period. Try a wider range or different indexes." }));
      $("#chart").replaceChildren(); $("#legend").replaceChildren(); note.textContent = ""; renderSources(docs);
      return;
    }
    if (docs.length === 1) {
      const s = stats[0];
      if (s.fromClamped) notes.push(`Data for ${docs[0].name} starts on ${fmtDate(s.fromDate, docs[0].freq)}, later than your From date.`);
      if (s.toClamped) notes.push(`Data ends on ${fmtDate(s.toDate, docs[0].freq)}, earlier than your To date.`);
    }
    const slots = state.sel.map((x) => x.slot);
    const series = docs.map((d, i) => {
      const w = C.window(d, from, to);
      return { doc: d, slot: slots[i], i0: w.i0, pts: C.seriesPoints(d, from, to, state.rebase && d.kind !== "rate") };
    });
    const densest = series.reduce((a, b) => (b.pts.length > a.pts.length ? b : a));
    current = {
      series, from, to,
      refDates: densest.pts.map((p) => p.d), refFreq: densest.doc.freq,
    };
    const isRate = docs[0].kind === "rate";
    if (state.log && !isRate && series.some((s) => s.pts.some((p) => p.v <= 0))) { state.log = false; notes.push("Log scale needs positive values, so it was switched off."); syncControls(); }
    if (docs.length > 1 && !state.rebase && new Set(docs.map((d) => d.unit)).size > 1)
      notes.push("These indexes use different units on one axis. Tick “Start at 100” to compare their movement fairly.");
    if (state.rebase && !isRate) notes.push("The dashed line marks the starting level, 100.");
    if (isRate) notes.push("Each point is a yearly percentage. Cumulative change compounds the yearly rates after the From year up to and including the To year, which matches the change in the price index between those two dates.");

    renderSummary(stats, docs, slots);
    renderLegend();
    note.textContent = notes.join(" ");
    $("#chart").setAttribute("aria-label",
      `Line chart of ${docs.map((d) => d.name).join(", ")} from ${fmtDate(from, "D")} to ${fmtDate(to, "D")}. Use left and right arrow keys to read values, or open the table view below.`);
    drawChart();
    renderSources(docs);
    if ($("#table-view").open) renderTable();
  }

  /* ---------- saved views (browser storage, optionally synced through Firebase) ---------- */
  const LS_KEY = "indextracker.views.v1";
  const local = {
    mode: "local",
    async list() { try { return JSON.parse(localStorage.getItem(LS_KEY) || "[]"); } catch (e) { return []; } },
    async save(v) {
      const all = await this.list();
      all.unshift({ id: String(Date.now()), ...v });
      try { localStorage.setItem(LS_KEY, JSON.stringify(all.slice(0, 30))); } catch (e) { notice("This browser blocked saving."); }
    },
    async remove(id) {
      const all = (await this.list()).filter((x) => x.id !== id);
      try { localStorage.setItem(LS_KEY, JSON.stringify(all)); } catch (e) { /* ignore */ }
    },
  };
  let store = local, cloud = null;
  const snapshot = () => ({ s: state.sel.map((x) => x.id), from: state.from, to: state.to, r: state.rebase, l: state.log });
  async function refreshViews() {
    const views = await store.list();
    const sel = $("#views");
    sel.replaceChildren(h("option", { value: "", text: views.length ? "Choose…" : "None saved" }),
      ...views.map((v) => h("option", { value: v.id, text: v.name })));
    $("#view-del").hidden = true;
    sel._views = views;
  }

  /* ---------- wiring ---------- */
  function setupControls() {
    $("#q").addEventListener("input", (e) => { pick.q = e.target.value; renderList(); });
    $("#numfmt").addEventListener("click", () => {
      NUMSTYLE = NUMSTYLE === "in" ? "intl" : "in";
      try { localStorage.setItem("indextracker.numfmt", NUMSTYLE); } catch (e) { /* ignore */ }
      renderNumBtn(); renderList(); renderFeatured(); render();
    });
    $("#jump").addEventListener("click", () => $("#results").scrollIntoView({ behavior: "smooth", block: "start" }));
    if ("IntersectionObserver" in window) {
      new IntersectionObserver((es) => { resultsInView = es[0].isIntersecting; updateJump(); }, { threshold: 0.15 }).observe($("#summary"));
    }
    $("#from").addEventListener("change", (e) => { state.from = e.target.value; state.range = ""; render(); });
    $("#to").addEventListener("change", (e) => { state.to = e.target.value; state.range = ""; render(); });
    document.querySelectorAll("[data-range]").forEach((b) => b.addEventListener("click", () => { applyRange(b.dataset.range); render(); }));
    $("#rebase").addEventListener("change", (e) => { state.rebase = e.target.checked; render(); });
    $("#log").addEventListener("change", (e) => { state.log = e.target.checked; render(); });
    $("#table-view").addEventListener("toggle", () => { if ($("#table-view").open) renderTable(); });
    $("#more").addEventListener("click", moreRows);
    $("#csv").addEventListener("click", downloadCsv);
    $("#csv-copy").addEventListener("click", copyCsv);

    $("#view-save").addEventListener("click", () => {
      if (!state.sel.length) return notice("Pick an index first.");
      $("#view-form").hidden = false; $("#view-save").hidden = true; $("#view-name").focus();
    });
    $("#view-cancel").addEventListener("click", () => { $("#view-form").hidden = true; $("#view-save").hidden = false; });
    $("#view-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = $("#view-name").value.trim() || state.sel.map((x) => byId[x.id].name).join(" vs ");
      try { await store.save({ name, state: snapshot() }); } catch (err) { return notice("Could not save the view: " + (err.message || err)); }
      $("#view-name").value = ""; $("#view-form").hidden = true; $("#view-save").hidden = false;
      refreshViews();
    });
    $("#views").addEventListener("change", (e) => {
      const v = (e.target._views || []).find((x) => x.id === e.target.value);
      $("#view-del").hidden = !v;
      if (v) { applyView(v.state); render(); }
    });
    $("#view-del").addEventListener("click", async () => { await store.remove($("#views").value); refreshViews(); });

    $("#theme").addEventListener("click", () => {
      const dark = getComputedStyle(document.documentElement).colorScheme === "dark";
      const next = dark ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem("indextracker.theme", next); } catch (e) { /* ignore */ }
    });
    try { const t = localStorage.getItem("indextracker.theme"); if (t) document.documentElement.dataset.theme = t; } catch (e) { /* ignore */ }

    let rz;
    new ResizeObserver(() => { clearTimeout(rz); rz = setTimeout(() => current && drawChart(), 80); }).observe($("#chart-wrap"));
  }

  async function setupCloud() {
    if (!window.FIREBASE_CONFIG) return;
    try {
      const mod = await import("./firebase-sync.js");
      cloud = await mod.init(window.FIREBASE_CONFIG, (user) => {
        store = user ? cloud.store : local;
        $("#account").hidden = !user;
        $("#account").textContent = user ? user.email || user.displayName || "Signed in" : "";
        $("#signin").textContent = user ? "Sign out" : "Sign in with Google";
        refreshViews();
      });
      $("#signin").hidden = false;
      $("#signin").addEventListener("click", () => cloud.toggle().catch((e) => notice("Sign-in failed: " + (e.message || e))));
    } catch (e) {
      notice("Cloud sync is unavailable (" + (e.message || e) + "). Views are saved in this browser instead.");
    }
  }

  async function start() {
    setupControls();
    const ok = await loadCatalog();
    if (!ok) return;
    if (!readHash()) {
      const first = byId["fx-usd-inr"] ? "fx-usd-inr" : catalog[0].id;
      state.sel = [{ id: first, slot: 1 }];
      applyRange("10");
    }
    if (!state.from || !state.to) applyRange("10");
    await render();
    refreshViews();
    setupCloud();
  }
  start();
})();
