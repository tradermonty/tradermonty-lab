// TraderMonty Lab — dynamic allocation engine for allocation cards (TM-001: QLD + Gold + Market Breadth).
// Pure functions only: no DOM, no storage, no network, no code from data. Loaded by the page as window.ALLOC
// and by Node for tests (module.exports).
//
// Model qld-gld-breadth-v1 (public spec 1.0):
//  - On the last trading day of each week (the next trading day falls in another week), read breadth b200 (0-100).
//    b200 >= riskOnMin -> risk_on; b200 <= riskOffMax -> risk_off; in between -> keep the previous state
//    (the first valid observation in between starts in risk_off). A missing or invalid value keeps the state.
//  - On the first trading day of the next week, at the open, trade back to that state's target weights, every week.
//    If the deciding week-end value was missing, that week's rebalance is skipped (holdings kept) and flagged.
//  - Control: the same weekly open rebalance to fixed weights, no breadth.
//  - Costs: one-way rate c on the amount bought and on the amount sold; cash moves free. The value after trading X
//    solves X = V - c * sum |w_i X - H_i| (first trade from cash: X = V / (1 + c)). Fractional shares.
//  - Dividends: entitlement fixed at the start of the ex-date from the previous day's closing shares (none on the
//    first day). Reinvested at that day's close in the same ETF without cost; if the position was fully sold that
//    morning, kept as cash until the next rebalance. Morning trades never use that day's close or dividend.
(function (root) {
  "use strict";
  const MODELS = { "qld-gld-breadth-v1": true };

  // ---------- calendar ----------
  // Monday of the week (UTC date arithmetic on YYYY-MM-DD), used only to tell weeks apart.
  function weekKey(d) {
    const t = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
    const dow = (new Date(t).getUTCDay() + 6) % 7; // Monday = 0
    return t - dow * 864e5;
  }
  // A trading day is a week end when the next trading day is in another week. The last day has no known next
  // trading day, so it is never a week end.
  function weekEnds(dates) {
    const out = new Set();
    for (let i = 0; i + 1 < dates.length; i++) if (weekKey(dates[i]) !== weekKey(dates[i + 1])) out.add(dates[i]);
    return out;
  }

  // ---------- model definition ----------
  function validateModel(card) {
    const errs = [], a = card && card.allocation;
    if (!card || card.kind !== "allocation") return ["not an allocation card"];
    if (!MODELS[card.model]) errs.push("unsupported model: " + card.model);
    if (!a) return errs.concat("allocation missing");
    if (a.indicator !== "b200") errs.push("indicator must be b200");
    if (!(isFinite(a.risk_off_max) && isFinite(a.risk_on_min) && a.risk_off_max >= 0 && a.risk_on_min <= 100 && a.risk_off_max < a.risk_on_min)) errs.push("thresholds must satisfy 0 <= risk_off_max < risk_on_min <= 100");
    if (a.frequency !== "weekly" || a.fill !== "next_trading_day_open") errs.push("frequency must be weekly with next-open fills");
    const syms = Array.isArray(card.symbols) ? card.symbols : [];
    if (!syms.length || new Set(syms).size !== syms.length) errs.push("symbols must be listed once each");
    const chkW = (w, name) => {
      if (!w || typeof w !== "object") { errs.push(name + ": weights missing"); return; }
      const keys = Object.keys(w);
      if (keys.some((k) => !syms.includes(k))) errs.push(name + ": weight for an unlisted symbol");
      if (syms.some((k) => !(k in w))) errs.push(name + ": every symbol needs a weight");
      if (keys.some((k) => !(isFinite(w[k]) && w[k] >= 0))) errs.push(name + ": weights must be non-negative numbers");
      const s = keys.reduce((x, k) => x + (+w[k] || 0), 0);
      if (Math.abs(s - 1) > 1e-9) errs.push(name + ": weights must add up to 100%");
    };
    chkW(a.states && a.states.risk_on, "risk_on"); chkW(a.states && a.states.risk_off, "risk_off");
    chkW(card.control && card.control.weights, "control");
    return errs;
  }

  // ---------- states ----------
  const validObs = (v) => typeof v === "number" && isFinite(v) && v >= 0 && v <= 100;
  // Weekly state from week-end observations, in order. obs: [{date, b200}] (b200 may be missing).
  // Returns [{date, b200, valid, state}] where state is the state in force after that week end (null = undecided).
  function weeklyStates(obs, a) {
    let st = null; const out = [];
    for (const o of obs) {
      const v = o.b200, ok = validObs(v);
      if (ok) {
        if (v >= a.risk_on_min) st = "risk_on";
        else if (v <= a.risk_off_max) st = "risk_off";
        else if (st === null) st = "risk_off";
      }
      out.push({ date: o.date, b200: ok ? v : null, valid: ok, state: st });
    }
    return out;
  }

  // ---------- trading ----------
  // Value after trading to weights w at prices px from holdings H (dollar values at px) and total V.
  function tradeTo(V, H, w, c) {
    const n = w.length; let X = V / (1 + c);
    if (c > 0) for (let it = 0; it < 200; it++) {
      let s = 0; for (let i = 0; i < n; i++) s += Math.abs(w[i] * X - H[i]);
      const nx = V - c * s; if (Math.abs(nx - X) < 1e-12 * Math.max(1, V)) { X = nx; break; } X = nx;
    } else X = V;
    let turn = 0; for (let i = 0; i < n; i++) turn += Math.abs(w[i] * X - H[i]);
    return { X, cost: V - X, turn };
  }

  // One holding's dividend on its ex-date. prevShares = shares at the previous close (entitlement), shares = shares
  // after that morning's trade. Paid in full; reinvested at the close in the same ETF if any shares remain, else cash.
  function settleDividend(prevShares, shares, perShare, close) {
    const paid = prevShares > 0 ? prevShares * perShare : 0;
    if (!paid) return { paid: 0, shares, cash: 0 };
    return shares > 0 ? { paid, shares: shares + paid / close, cash: 0 } : { paid, shares, cash: paid };
  }

  // ---------- data checks ----------
  // series: {SYM: {date:[], open:[], close:[]}}. Rejects unsorted, duplicate, non-finite or non-positive bars.
  function checkSeries(sym, s) {
    if (!s || !Array.isArray(s.date) || !s.date.length) return `${sym}: no prices`;
    for (let i = 0; i < s.date.length; i++) {
      if (i && !(s.date[i] > s.date[i - 1])) return `${sym}: dates out of order or repeated at ${s.date[i]}`;
      if (!(isFinite(s.open[i]) && s.open[i] > 0 && isFinite(s.close[i]) && s.close[i] > 0)) return `${sym}: bad open or close on ${s.date[i]}`;
    }
    return "";
  }

  // ---------- simulation ----------
  // opts: {card, series, divs: {SYM: [[date, perShare]]}, breadth: Map(date -> {b200}), from, to, cap, costBps, benchSym}
  // Returns {ok:false, errors:[...]} or the full result.
  function run(opts) {
    const card = opts.card, a = card.allocation, syms = card.symbols, errors = [], warnings = [];
    const me = validateModel(card); if (me.length) return { ok: false, errors: me };
    for (const s of syms) { const e = checkSeries(s, opts.series[s]); if (e) errors.push(e); }
    if (errors.length) return { ok: false, errors };
    const S = syms.map((s) => opts.series[s]), idx = S.map((s) => new Map(s.date.map((d, i) => [d, i])));
    const firsts = syms.map((s, k) => S[k].date[0]), lasts = syms.map((s, k) => S[k].date[S[k].date.length - 1]);
    const from = opts.from || "0000-00-00";
    const bKeys = opts.breadth ? [...opts.breadth.keys()].sort() : [];
    if (!bKeys.length) return { ok: false, errors: ["no breadth data"] };
    const bLast = bKeys[bKeys.length - 1], toIn = opts.to || "9999-99-99", to = bLast < toIn ? bLast : toIn;
    const lo = [from, ...firsts].reduce((x, y) => (y > x ? y : x)), hi = [to, ...lasts].reduce((x, y) => (y < x ? y : x));
    const truncated = [];
    // Report a cut only when it shortens the period: a requested date, or another series that goes further.
    const maxFirst = firsts.reduce((x, y) => (y > x ? y : x)), minFirst = firsts.reduce((x, y) => (y < x ? y : x));
    const maxLast = lasts.reduce((x, y) => (y > x ? y : x)), minLast = lasts.reduce((x, y) => (y < x ? y : x));
    if (bLast === hi && (bLast < toIn && (opts.to || maxLast > bLast))) truncated.push({ sym: "breadth", edge: "end", date: bLast });
    syms.forEach((s, k) => {
      if (firsts[k] === lo && firsts[k] > from && (opts.from || minFirst < firsts[k])) truncated.push({ sym: s, edge: "start", date: firsts[k] });
      if (lasts[k] === hi && lasts[k] < to && (opts.to || maxLast > lasts[k] || bLast > lasts[k])) truncated.push({ sym: s, edge: "end", date: lasts[k] });
    });
    // Union of the ETFs' dates in range: a date only some ETFs have is a gap, not a holiday.
    const uni = [...new Set(S.flatMap((s) => s.date.filter((d) => d >= lo && d <= hi)))].sort();
    const gaps = [];
    for (const d of uni) syms.forEach((s, k) => { if (!idx[k].has(d)) gaps.push({ sym: s, date: d }); });
    if (gaps.length) return { ok: false, errors: gaps.slice(0, 5).map((g) => `${g.sym}: no price on ${g.date} while the other ETFs trade`), gaps };
    // Full trading calendar for week ends: every ETF date (before the window too) plus breadth dates before the ETFs.
    const etfDates = [...new Set(S.flatMap((s) => s.date))].sort();
    const bDates = bKeys.filter((d) => d < etfDates[0]);
    const cal = [...bDates, ...etfDates], ends = weekEnds(cal), calIdx = new Map(cal.map((d, i) => [d, i]));
    // Week-end states through the last week end before the window ends.
    const obs = cal.filter((d) => ends.has(d) && d < hi).map((d) => ({ date: d, b200: opts.breadth && opts.breadth.get(d) ? opts.breadth.get(d).b200 : null }));
    const wk = weeklyStates(obs, a), wkBy = new Map(wk.map((x) => [x.date, x]));
    const histFrom = (wk.find((x) => x.valid) || {}).date || null;
    // First week-start trading day in the window whose previous trading day is a week end with a valid value.
    const prevDay = (d) => { const i = calIdx.get(d); return i > 0 ? cal[i - 1] : null; };
    let t0 = -1;
    for (let i = 0; i < uni.length; i++) { const p = prevDay(uni[i]); const w = p && ends.has(p) ? wkBy.get(p) : null; if (w && w.valid && w.state) { t0 = i; break; } }
    if (t0 < 0) return { ok: false, errors: [histFrom ? "no week start in the period with a valid breadth value the week before" : "no valid breadth week-end value: the state cannot be decided"], histFrom };
    const D = uni.slice(t0);
    if (D.length < 30) return { ok: false, errors: [`only ${D.length} trading days from the first possible start (${D[0] || "-"}); at least 30 are needed`] };
    const c = (opts.costBps || 0) / 10000, cap = opts.cap;
    const divMap = syms.map((s) => new Map((opts.divs[s] || []).map(([d, v]) => [d, v])));
    const divDates = syms.map((s) => (opts.divs[s] || []).map((x) => x[0]).sort());
    const W = (st) => syms.map((s) => a.states[st][s]), Wc = syms.map((s) => card.control.weights[s]);
    // dividends with ex-date in (prev, d]
    const divsIn = (k, prev, d) => { let x = 0; for (const e of divDates[k]) if (e > prev && e <= d) x += divMap[k].get(e); return x; };
    function sim(kind) {
      let sh = syms.map(() => 0), cash = cap, state = null, costs = 0, trades = 0, changes = 0, lastState = null;
      const daily = [], weekly = [], eq = [];
      for (let i = 0; i < D.length; i++) {
        const d = D[i], prev = i ? D[i - 1] : prevDay(d), op = syms.map((s, k) => S[k].open[idx[k].get(d)]), cl = syms.map((s, k) => S[k].close[idx[k].get(d)]);
        // 1. dividend entitlement from the previous close's shares
        const prevSh = sh.slice(), dps = syms.map((s, k) => (i ? divsIn(k, prev, d) : 0));
        // 2. weekly rebalance at the open
        const p = prevDay(d), isStart = i === 0 || (p && ends.has(p) && D[i - 1] === p);
        let dayCost = 0, rec = null;
        if (isStart) {
          const w = p ? wkBy.get(p) : null;
          let target = null, skipped = false;
          if (kind === "model") {
            if (w && w.valid && w.state) { target = W(w.state); if (lastState && w.state !== lastState) changes++; lastState = w.state; state = w.state; }
            else { skipped = true; }
          } else target = Wc;
          const H = sh.map((x, k) => x * op[k]), V = cash + H.reduce((x, y) => x + y, 0), before = H.map((h) => h / V);
          if (target) {
            const r = i === 0 ? { X: cash / (1 + c), cost: cash - cash / (1 + c), turn: cash / (1 + c) } : tradeTo(V, H, target, c);
            const nsh = target.map((wt, k) => (wt * r.X) / op[k]), amt = nsh.map((x, k) => (x - sh[k]) * op[k]);
            if (r.turn > 1e-9 * V) trades++;
            sh = nsh; cash = 0; costs += r.cost; dayCost = r.cost;
            rec = { judge: p, b200: w ? w.b200 : null, state: kind === "model" ? state : "control", fill: d, V, X: r.X, before, after: target.slice(), amounts: amt, cost: r.cost, turn: r.turn, skipped: false };
          } else rec = { judge: p, b200: w ? w.b200 : null, state, fill: d, V, X: V, before, after: before, amounts: syms.map(() => 0), cost: 0, turn: 0, skipped: true };
          weekly.push(rec);
          if (skipped) warnings.push({ kind: "missing_breadth", date: p });
        }
        // 3. dividends: reinvest at the close in the same ETF, or keep as cash if that ETF was fully sold
        let paid = 0;
        dps.forEach((ps, k) => { if (!ps) return; const r = settleDividend(prevSh[k], sh[k], ps, cl[k]); paid += r.paid; sh[k] = r.shares; cash += r.cash; });
        const val = cash + sh.reduce((x, n, k) => x + n * cl[k], 0);
        eq.push(val);
        daily.push({ date: d, equity: val, shares: sh.slice(), cash, weights: sh.map((n, k) => (n * cl[k]) / val), dividends: paid, cost: dayCost });
      }
      let pk = -Infinity; daily.forEach((r) => { pk = Math.max(pk, r.equity); r.dd = r.equity / pk - 1; });
      return { eq, daily, weekly, costs, trades, changes, avgW: syms.map((s, k) => daily.reduce((x, r) => x + r.weights[k], 0) / daily.length), riskOffWeeks: weekly.filter((r) => r.state === "risk_off" && !r.skipped).length };
    }
    const model = sim("model"), control = sim("control");
    // Optional buy and hold of the benchmark: same first open, same costs and dividend rule; omitted if any day is missing.
    let bench = null, benchNote = "";
    const bs = opts.benchSym && opts.series[opts.benchSym];
    if (opts.benchSym) {
      const e = bs ? checkSeries(opts.benchSym, bs) : `${opts.benchSym}: no prices`;
      const bi = bs ? new Map(bs.date.map((d, i) => [d, i])) : null;
      if (e) benchNote = e; else if (D.some((d) => !bi.has(d))) benchNote = `${opts.benchSym}: prices do not cover every day of the period`;
      else if (!opts.divs[opts.benchSym]) benchNote = `${opts.benchSym}: dividend history not available`;
      else {
        const bd = (opts.divs[opts.benchSym] || []).slice().sort((x, y) => (x[0] < y[0] ? -1 : 1));
        let n = 0; const eq = [];
        for (let i = 0; i < D.length; i++) {
          const d = D[i], j = bi.get(d);
          if (i === 0) n = cap / (1 + c) / bs.open[j];
          else { let ps = 0; for (const [x, v] of bd) if (x > D[i - 1] && x <= d) ps += v; if (ps) n += (n * ps) / bs.close[j]; }
          eq.push(n * bs.close[j]);
        }
        bench = { sym: opts.benchSym, eq, cost: cap - cap / (1 + c) };
      }
    }
    const missingWeeks = [...new Set(warnings.filter((w) => w.kind === "missing_breadth").map((w) => w.date))];
    return { ok: true, dates: D, syms, start: D[0], end: D[D.length - 1], range: { lo, hi }, histFrom, breadthRange: { first: bKeys[0], last: bLast }, truncated, model, control, bench, benchNote, missingWeeks, incomplete: missingWeeks.length > 0 };
  }

  const api = { weekKey, weekEnds, validateModel, weeklyStates, tradeTo, settleDividend, checkSeries, run, MODELS };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.ALLOC = api;
})(typeof window !== "undefined" ? window : globalThis);
