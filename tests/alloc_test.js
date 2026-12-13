// Unit tests for alloc.js (TM-001 engine). Synthetic data only. Expected numbers are written by hand from the
// work order's formulas, never taken from the engine. Run: node tests/alloc_test.js
"use strict";
const path = require("path");
const A = require(path.join(__dirname, "..", "alloc.js"));
const CARD = require(path.join(__dirname, "..", "data", "strategies.json")).cards.find((c) => c.id === "tm-001");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log("PASS", name); } catch (e) { fail++; console.log("FAIL", name, "-", e.message); }
}
const USD = 1e-6, SH = 1e-7;
function near(a, b, tol, what) { if (!(Math.abs(a - b) <= tol)) throw new Error(`${what || "value"}: got ${a}, want ${b} (tol ${tol})`); }
function eq(a, b, what) { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error(`${what || "value"}: got ${x}, want ${y}`); }
function ok(c, what) { if (!c) throw new Error(what || "assertion failed"); }

// ---- synthetic data helpers ----
function weekdays(from, n, skip = []) { // n weekdays from `from`, skipping listed dates
  const out = []; let t = Date.parse(from + "T00:00:00Z");
  while (out.length < n) { const d = new Date(t), w = d.getUTCDay(), s = d.toISOString().slice(0, 10); if (w && w !== 6 && !skip.includes(s)) out.push(s); t += 864e5; }
  return out;
}
function flat(dates, px = 100) { return { date: dates.slice(), open: dates.map(() => px), close: dates.map(() => px) }; }
function breadthAll(dates, v) { return new Map(dates.map((d) => [d, { b200: typeof v === "function" ? v(d) : v }])); }
const isWeekEnd = (dates) => { const e = A.weekEnds(dates); return (d) => e.has(d); };
function base(dates, b, extra = {}) {
  return Object.assign({ card: CARD, series: { QLD: flat(dates), GLD: flat(dates), BIL: flat(dates) }, divs: { QLD: [], GLD: [], BIL: [] }, breadth: b, cap: 100000, costBps: 0 }, extra);
}

// ---- model definition ----
t("card definition passes validation", () => eq(A.validateModel(CARD), []));
t("validation rejects bad weights, duplicate symbols, threshold order, unknown model", () => {
  const c = JSON.parse(JSON.stringify(CARD));
  c.allocation.states.risk_off.BIL = 0.3; ok(A.validateModel(c).some((e) => /100%/.test(e)), "sum");
  const c2 = JSON.parse(JSON.stringify(CARD)); c2.allocation.states.risk_on.GLD = -0.1; c2.allocation.states.risk_on.QLD = 1.1; ok(A.validateModel(c2).some((e) => /non-negative/.test(e)), "negative");
  const c3 = JSON.parse(JSON.stringify(CARD)); c3.symbols = ["QLD", "GLD", "GLD"]; ok(A.validateModel(c3).some((e) => /once/.test(e)), "dup");
  const c4 = JSON.parse(JSON.stringify(CARD)); c4.allocation.risk_on_min = 40; ok(A.validateModel(c4).some((e) => /thresholds/.test(e)), "order");
  const c5 = JSON.parse(JSON.stringify(CARD)); c5.model = "eval-me"; ok(A.validateModel(c5).some((e) => /unsupported/.test(e)), "model");
});

// ---- states ----
t("states 50,55,54,46,45,50,55 -> off,on,on,on,off,off,on", () => {
  const r = A.weeklyStates([50, 55, 54, 46, 45, 50, 55].map((v, i) => ({ date: "d" + i, b200: v })), CARD.allocation);
  eq(r.map((x) => x.state), ["risk_off", "risk_on", "risk_on", "risk_on", "risk_off", "risk_off", "risk_on"]);
});
t("blank, non-finite and out-of-range values are missing, never 0", () => {
  const r = A.weeklyStates([60, null, NaN, -1, 101, "", 44].map((v, i) => ({ date: "d" + i, b200: v })), CARD.allocation);
  eq(r.map((x) => x.state), ["risk_on", "risk_on", "risk_on", "risk_on", "risk_on", "risk_on", "risk_off"]);
  eq(r.map((x) => x.valid), [true, false, false, false, false, false, true]);
});

// ---- calendar ----
t("Thursday is the week end when Friday and Monday are closed (year end): fill Tuesday open", () => {
  // 2026-12-31 Thu; 2027-01-01 Fri holiday; 2027-01-04 Mon closed (synthetic); 2027-01-05 Tue
  const cal = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-05", "2027-01-06"];
  const e = A.weekEnds(cal); ok(e.has("2026-12-31"), "Thu is week end"); ok(!e.has("2027-01-06"), "last day is never a week end"); eq(e.size, 1);
  // full run: the Thursday state decides the Tuesday fill
  const pre = weekdays("2026-11-02", 50, ["2027-01-01", "2027-01-04", "2026-11-26"]).filter((d) => d <= "2026-12-31");
  const post = weekdays("2027-01-05", 30);
  const dates = pre.concat(post);
  const b = breadthAll(dates, (d) => (d === "2026-12-31" ? 40 : 60));
  const r = A.run(base(dates, b, { from: "2026-12-21" }));
  ok(r.ok, r.errors);
  const w = r.model.weekly.find((x) => x.fill === "2027-01-05");
  ok(w, "rebalance on Tuesday 2027-01-05"); eq(w.judge, "2026-12-31"); eq(w.state, "risk_off");
  ok(!r.model.weekly.some((x) => x.fill === "2027-01-04" || x.fill === "2027-01-01"), "no fill on closed days");
});

// ---- trade math ----
t("all opens 100, $100k, Risk On, 0 bps: QLD 500, GLD 500, BIL 0; no trade next week", () => {
  const dates = weekdays("2026-01-05", 45), b = breadthAll(dates, 60);
  const r = A.run(base(dates, b));
  ok(r.ok, r.errors);
  const d0 = r.model.daily[0];
  near(d0.shares[0], 500, SH, "QLD"); near(d0.shares[1], 500, SH, "GLD"); near(d0.shares[2], 0, SH, "BIL");
  eq(r.model.trades, 1, "only the first fill trades");
  ok(r.model.weekly.length > 3, "weekly rebalances still run"); ok(r.model.weekly.slice(1).every((w) => w.turn < 1e-6), "zero turnover later");
});
t("first trade, Risk On, 5 bps: invested 99,950.02498751, cost 49.97501249", () => {
  const dates = weekdays("2026-01-05", 45), b = breadthAll(dates, 60);
  const r = A.run(base(dates, b, { costBps: 5 }));
  const w = r.model.weekly[0];
  near(w.X, 99950.02498751, USD, "invested"); near(w.cost, 49.97501249, USD, "cost");
});
t("QLD 500 + GLD 500, opens 120/100/100, Risk Off, 0 bps: before 110,000; after QLD 229.16666667, GLD 550, BIL 275", () => {
  const r = A.tradeTo(110000, [60000, 50000, 0], [0.25, 0.5, 0.25], 0);
  near(r.X, 110000, USD); near(r.cost, 0, USD);
  near((0.25 * r.X) / 120, 229.16666667, SH, "QLD"); near((0.5 * r.X) / 100, 550, SH, "GLD"); near((0.25 * r.X) / 100, 275, SH, "BIL");
});
t("same, 5 bps: after 109,967.50812297, cost 32.49187703, traded 64,983.75406148; after + cost = before", () => {
  const r = A.tradeTo(110000, [60000, 50000, 0], [0.25, 0.5, 0.25], 0.0005);
  near(r.X, 109967.50812297, USD, "after"); near(r.cost, 32.49187703, USD, "cost"); near(r.turn, 64983.75406148, USD, "traded");
  near(r.X + r.cost, 110000, USD, "balance");
});
t("same case through the full engine (week 2 opens 120/100/100, state turns Risk Off)", () => {
  const dates = weekdays("2026-01-05", 45), ends = isWeekEnd(dates);
  const wk2 = dates.find((d, i) => i > 0 && ends(dates[i - 1]) && dates.indexOf(d) > 5);
  const firstEnd = dates.find(ends);
  // prices 100 until the week-2 open; QLD opens and stays at 120 from then on
  const q = flat(dates); dates.forEach((d, i) => { if (d >= wk2) { q.open[i] = 120; q.close[i] = 120; } });
  const b = breadthAll(dates, (d) => (d < firstEnd ? 60 : d === firstEnd ? 60 : 40));
  const r = A.run(base(dates, b, { series: { QLD: q, GLD: flat(dates), BIL: flat(dates) } }));
  ok(r.ok, r.errors);
  const w = r.model.weekly.find((x) => x.fill === wk2);
  eq(w.state, "risk_off"); near(w.V, 110000, USD, "before");
  const day = r.model.daily.find((x) => x.date === wk2);
  near(day.shares[0], 229.16666667, SH, "QLD"); near(day.shares[1], 550, SH, "GLD"); near(day.shares[2], 275, SH, "BIL");
});

// ---- dividends ----
t("ex-date: 100 shares sold to 40 that morning, $2, close 100: $200 paid, 42 shares; fully sold: $200 cash; new buy: 0", () => {
  const a = A.settleDividend(100, 40, 2, 100); near(a.paid, 200, USD); near(a.shares, 42, SH); near(a.cash, 0, USD);
  const b = A.settleDividend(100, 0, 2, 100); near(b.paid, 200, USD); near(b.shares, 0, SH); near(b.cash, 200, USD);
  const c = A.settleDividend(0, 500, 2, 100); near(c.paid, 0, USD); near(c.shares, 500, SH);
});
t("engine: no dividend on the first day; held shares paid; fully sold position keeps cash until next rebalance", () => {
  const dates = weekdays("2026-01-05", 45), ends = isWeekEnd(dates);
  const starts = dates.filter((d, i) => i > 0 && ends(dates[i - 1]));
  const t0 = dates[0], s2 = starts[0], s3 = starts[1];
  // week 1 risk off (BIL held), from week 2 risk on (BIL fully sold). BIL pays $2 on t0 (first day) and on s2.
  const firstEnd = dates.find(ends);
  const b = breadthAll(dates, (d) => (d < firstEnd ? 40 : 60));
  const pre = weekdays("2025-12-01", 25).filter((d) => d < t0);
  const all = pre.concat(dates), bb = breadthAll(all, (d) => (d < t0 ? 40 : d < firstEnd ? 40 : 60));
  const r = A.run(base(all, bb, { from: t0, divs: { QLD: [], GLD: [], BIL: [[t0, 2], [s2, 2]] } }));
  ok(r.ok, r.errors);
  eq(r.start, t0);
  const d0 = r.model.daily[0]; near(d0.dividends, 0, USD, "first day"); near(d0.shares[2], 250, SH, "BIL bought");
  const d2 = r.model.daily.find((x) => x.date === s2); near(d2.dividends, 500, USD, "250 x $2"); near(d2.shares[2], 0, SH); near(d2.cash, 500, USD, "kept as cash");
  const d3 = r.model.daily.find((x) => x.date === s3); near(d3.cash, 0, USD, "cash reinvested at next rebalance"); near(d3.equity, 100500, USD);
});

// ---- equivalence with the control ----
t("all weeks Risk On equals the fixed control daily (values and costs)", () => {
  const dates = weekdays("2026-01-05", 60);
  const q = flat(dates), g = flat(dates); dates.forEach((d, i) => { q.open[i] = 100 + i; q.close[i] = 101 + i * 1.1; g.open[i] = 100 - i * 0.2; g.close[i] = 99.9 - i * 0.21; });
  const r = A.run(base(dates, breadthAll(dates, 70), { costBps: 5, series: { QLD: q, GLD: g, BIL: flat(dates) } }));
  r.model.daily.forEach((x, i) => { near(x.equity, r.control.daily[i].equity, USD, "equity " + x.date); near(x.cost, r.control.daily[i].cost, USD, "cost " + x.date); });
  near(r.model.costs, r.control.costs, USD);
});
t("all weeks Risk Off leaves the control unchanged", () => {
  const dates = weekdays("2026-01-05", 60);
  const q = flat(dates); dates.forEach((d, i) => { q.open[i] = 100 + i; q.close[i] = 101 + i; });
  const S = { QLD: q, GLD: flat(dates), BIL: flat(dates) };
  const on = A.run(base(dates, breadthAll(dates, 70), { costBps: 5, series: S })), off = A.run(base(dates, breadthAll(dates, 30), { costBps: 5, series: S }));
  on.control.daily.forEach((x, i) => near(x.equity, off.control.daily[i].equity, USD));
  ok(off.model.daily[off.model.daily.length - 1].equity !== on.model.daily[on.model.daily.length - 1].equity, "model differs");
});

// ---- missing data, end of test, future data ----
t("missing week-end value: that week is not traded, warned, data incomplete; control still trades", () => {
  const dates = weekdays("2026-01-05", 45), ends = dates.filter(isWeekEnd(dates));
  const miss = ends[1];
  const b = breadthAll(dates, (d) => (d === miss ? null : d < ends[1] ? 60 : 40));
  const r = A.run(base(dates, b));
  ok(r.ok, r.errors); ok(r.incomplete, "incomplete"); eq(r.missingWeeks, [miss]);
  const w = r.model.weekly.find((x) => x.judge === miss); ok(w.skipped, "skipped"); near(w.turn, 0, USD);
  ok(!r.control.weekly.find((x) => x.judge === miss).skipped, "control not skipped");
  // the next week uses its own value (40 -> risk off), not a later value filled back
  eq(r.model.weekly.find((x) => x.judge === ends[2]).state, "risk_off");
});
t("test ending mid-week: no phantom trade on the last day", () => {
  const dates = weekdays("2026-01-05", 38); // ends on a Wednesday
  ok(new Date(dates[dates.length - 1] + "T00:00:00Z").getUTCDay() === 3, "ends Wednesday");
  const r = A.run(base(dates, breadthAll(dates, (d) => (d > "2026-02-10" ? 30 : 60))));
  const last = dates[dates.length - 1];
  ok(!r.model.weekly.some((w) => w.fill === last || w.judge === last), "no trade or decision on the last day");
});
t("future data does not change the past; tomorrow's close does not change today's open fill", () => {
  const all = weekdays("2026-01-05", 70), short = all.slice(0, 50);
  const mk = (ds) => { const q = flat(ds); ds.forEach((d, i) => { q.open[i] = 100 + Math.sin(i) * 5; q.close[i] = 100 + Math.cos(i) * 5; }); return q; };
  const bf = (d) => (d.slice(8) < "15" ? 60 : 40);
  const a = A.run(base(short, breadthAll(short, bf), { costBps: 5, series: { QLD: mk(short), GLD: flat(short), BIL: flat(short) } }));
  const b = A.run(base(all, breadthAll(all, bf), { costBps: 5, series: { QLD: mk(all), GLD: flat(all), BIL: flat(all) } }));
  a.model.daily.forEach((x, i) => { const y = b.model.daily[i]; near(x.equity, y.equity, USD); near(x.cost, y.cost, USD); x.shares.forEach((s, k) => near(s, y.shares[k], SH)); });
  a.model.weekly.forEach((w, i) => eq(w.state, b.model.weekly[i].state));
  // change the close of the day after a rebalance: the rebalance shares stay the same
  const fill = b.model.weekly[2].fill, j = all.indexOf(fill);
  const q2 = mk(all); q2.close[j + 1] *= 1.5;
  const c = A.run(base(all, breadthAll(all, bf), { costBps: 5, series: { QLD: q2, GLD: flat(all), BIL: flat(all) } }));
  const k = c.model.daily.findIndex((x) => x.date === fill);
  c.model.daily[k].shares.forEach((s, m) => near(s, b.model.daily[k].shares[m], SH));
});

// ---- start rules ----
t("start: first week start at or after `from` whose previous week-end value is valid; history before is not traded", () => {
  const dates = weekdays("2026-01-05", 60), ends = dates.filter(isWeekEnd(dates));
  const b = breadthAll(dates, (d) => (d < ends[2] ? null : 50)); // first valid value is mid-band
  const r = A.run(base(dates, b));
  ok(r.ok, r.errors); eq(r.histFrom, ends[2]);
  eq(r.start, dates[dates.indexOf(ends[2]) + 1]); eq(r.model.weekly[0].state, "risk_off", "mid-band first observation starts defensive");
});
t("never a valid week-end value: undecided, no result", () => {
  const dates = weekdays("2026-01-05", 40); const r = A.run(base(dates, breadthAll(dates, null)));
  ok(!r.ok && /cannot be decided/.test(r.errors[0]), JSON.stringify(r.errors));
});

// ---- bad inputs ----
t("a gap in one ETF only is rejected (not hidden by intersecting dates)", () => {
  const dates = weekdays("2026-01-05", 45), g = flat(dates.filter((d) => d !== dates[20]));
  const r = A.run(base(dates, breadthAll(dates, 60), { series: { QLD: flat(dates), GLD: g, BIL: flat(dates) } }));
  ok(!r.ok && /GLD: no price on/.test(r.errors[0]), JSON.stringify(r.errors));
});
t("non-positive, non-finite and duplicate bars are rejected", () => {
  const dates = weekdays("2026-01-05", 45);
  const q = flat(dates); q.open[5] = 0; ok(!A.run(base(dates, breadthAll(dates, 60), { series: { QLD: q, GLD: flat(dates), BIL: flat(dates) } })).ok, "zero open");
  const q2 = flat(dates); q2.close[5] = NaN; ok(!A.run(base(dates, breadthAll(dates, 60), { series: { QLD: q2, GLD: flat(dates), BIL: flat(dates) } })).ok, "NaN close");
  const q3 = flat(dates); q3.date[6] = q3.date[5]; ok(!A.run(base(dates, breadthAll(dates, 60), { series: { QLD: q3, GLD: flat(dates), BIL: flat(dates) } })).ok, "duplicate date");
});
t("29 trading days from the start is rejected; 30 runs", () => {
  const d29 = weekdays("2026-01-05", 5 + 29), d30 = weekdays("2026-01-05", 5 + 30); // first week (Mon-Fri) + next Mon is t0
  const r29 = A.run(base(d29, breadthAll(d29, 60), { from: "2026-01-12" })), r30 = A.run(base(d30, breadthAll(d30, 60), { from: "2026-01-12" }));
  ok(!r29.ok && /30/.test(r29.errors[0]), JSON.stringify(r29.errors)); ok(r30.ok && r30.dates.length === 30, "30 days ok");
});
t("breadth ending early truncates the period and says so", () => {
  const dates = weekdays("2026-01-05", 60), b = breadthAll(dates.slice(0, 45), 60);
  const r = A.run(base(dates, b)); ok(r.ok, r.errors); eq(r.end, dates[44]); ok(r.truncated.some((x) => x.sym === "breadth"), "noted");
});
t("QQQ benchmark: omitted (only that series) when a day is missing; buy and hold with cost otherwise", () => {
  const dates = weekdays("2026-01-05", 45), b = breadthAll(dates, 60);
  const qq = flat(dates.filter((d, i) => i !== 20));
  const r = A.run(base(dates, b, { benchSym: "QQQ", series: { QLD: flat(dates), GLD: flat(dates), BIL: flat(dates), QQQ: qq }, divs: { QLD: [], GLD: [], BIL: [], QQQ: [] } }));
  ok(r.ok && !r.bench && /QQQ/.test(r.benchNote), "omitted"); eq(r.start, dates[5], "main period unchanged"); eq(r.end, dates[44]);
  const r2 = A.run(base(dates, b, { costBps: 5, benchSym: "QQQ", series: { QLD: flat(dates), GLD: flat(dates), BIL: flat(dates), QQQ: flat(dates) }, divs: { QLD: [], GLD: [], BIL: [], QQQ: [[dates[10], 1]] } }));
  near(r2.bench.eq[0], 100000 / 1.0005, USD, "day one"); near(r2.bench.eq[10], (100000 / 1.0005) * 1.01, USD, "dividend reinvested"); near(r2.bench.eq[4], 100000 / 1.0005, USD, "before ex-date");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
