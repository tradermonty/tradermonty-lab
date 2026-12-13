// TraderMonty Lab: rules written in plain words. Claude turns the words into a small JSON rule built from fixed parts;
// this file checks that JSON, computes it on daily bars and shows it back in words. No code from Claude is run.
(function () {
  const IND = {
    close: { n: false }, open: { n: false }, high: { n: false }, low: { n: false }, volume: { n: false },
    sma: { n: true }, ema: { n: true }, rsi: { n: true }, highest: { n: true, of: ["high", "close"] }, lowest: { n: true, of: ["low", "close"] },
    ret: { n: true }, breadth50: { n: false, breadth: true }, breadth200: { n: false, breadth: true },
  };
  const OPS = [">", ">=", "<", "<=", "crossesAbove", "crossesBelow"];

  // ---------- checking ----------
  function checkExpr(e, path, errs) {
    if (typeof e === "number") { if (!isFinite(e)) errs.push(path + ": number"); return; }
    if (!e || typeof e !== "object" || !IND[e.ind]) { errs.push(path + ": unknown indicator " + JSON.stringify(e && e.ind)); return; }
    const d = IND[e.ind];
    if (d.n) { if (!Number.isInteger(e.n) || e.n < 1 || e.n > 400) errs.push(path + ".n: 1-400"); } else if (e.n != null) delete e.n;
    if (d.of) { if (e.of == null) e.of = d.of[0]; if (!d.of.includes(e.of)) errs.push(path + ".of"); } else delete e.of;
    if (e.ago != null && (!Number.isInteger(e.ago) || e.ago < 0 || e.ago > 250)) errs.push(path + ".ago: 0-250");
    if (e.times != null && (!isFinite(e.times) || e.times <= 0 || e.times > 10)) errs.push(path + ".times");
    for (const k of Object.keys(e)) if (!["ind", "n", "of", "ago", "times"].includes(k)) delete e[k];
  }
  function checkCond(c, path, errs, depth) {
    if (depth > 6) { errs.push(path + ": too deep"); return; }
    if (!c || typeof c !== "object") { errs.push(path + ": condition"); return; }
    if (Array.isArray(c.all) || Array.isArray(c.any)) {
      const list = c.all || c.any; if (!list.length || list.length > 12) errs.push(path + ": 1-12 items");
      list.forEach((x, i) => checkCond(x, path + "[" + i + "]", errs, depth + 1)); return;
    }
    if (c.not) { checkCond(c.not, path + ".not", errs, depth + 1); return; }
    if (Array.isArray(c.cmp) && c.cmp.length === 3) {
      if (!OPS.includes(c.cmp[1])) errs.push(path + ": operator " + c.cmp[1]);
      checkExpr(c.cmp[0], path + ".left", errs); checkExpr(c.cmp[2], path + ".right", errs); return;
    }
    errs.push(path + ": unknown condition");
  }
  function check(rule) {
    const errs = [];
    if (!rule || typeof rule !== "object") return ["rule is not an object"];
    if (typeof rule.name !== "string" || !rule.name.trim()) rule.name = "My rule";
    rule.name = rule.name.slice(0, 60);
    checkCond(rule.entry, "entry", errs, 0);
    if (rule.exit === "none") { if (!rule.stopLossPct && !rule.takeProfitPct && !rule.trailingStopPct && !rule.maxHoldDays) errs.push("exit none needs a stop, target or time exit"); }
    else if (rule.exit != null) checkCond(rule.exit, "exit", errs, 0);
    for (const k of ["stopLossPct", "takeProfitPct", "trailingStopPct"]) if (rule[k] != null && !(rule[k] > 0 && rule[k] < 100)) errs.push(k + ": 0-100");
    if (rule.checkOn == null || rule.checkOn === "day") delete rule.checkOn; else if (!["week", "month"].includes(rule.checkOn)) errs.push("checkOn: day, week or month");
    if (rule.maxHoldDays != null && !(Number.isInteger(rule.maxHoldDays) && rule.maxHoldDays >= 1 && rule.maxHoldDays <= 2000)) errs.push("maxHoldDays");
    return errs;
  }
  function usesBreadth(rule) { return JSON.stringify(rule).includes('"breadth'); }

  // ---------- computing ----------
  function smaA(a, n) { const o = new Float64Array(a.length).fill(NaN); let s = 0; for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; if (i >= n - 1) o[i] = s / n; } return o; }
  function emaA(a, n) { const o = new Float64Array(a.length).fill(NaN), k = 2 / (n + 1); let e = NaN, s = 0; for (let i = 0; i < a.length; i++) { if (i < n) { s += a[i]; if (i === n - 1) { e = s / n; o[i] = e; } } else { e = a[i] * k + e * (1 - k); o[i] = e; } } return o; }
  function rsiA(c, n) {
    const o = new Float64Array(c.length).fill(NaN); let g = 0, l = 0;
    for (let i = 1; i < c.length; i++) {
      const d = c[i] - c[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
      if (i <= n) { g += up; l += dn; if (i === n) { g /= n; l /= n; o[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); } }
      else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; o[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); }
    }
    return o;
  }
  function extreme(a, n, max) { const o = new Float64Array(a.length).fill(NaN); for (let i = n - 1; i < a.length; i++) { let v = a[i]; for (let j = i - n + 1; j < i; j++) v = max ? Math.max(v, a[j]) : Math.min(v, a[j]); o[i] = v; } return o; }
  function breadthA(s, B, key) {
    const o = new Float64Array(s.date.length).fill(NaN); if (!B) return o;
    let k = 0, last = null; const di = B.dates;
    for (let i = 0; i < s.date.length; i++) { while (k < di.length && di[k] <= s.date[i]) { last = B.map.get(di[k]); k++; } if (last && last[key] != null) o[i] = last[key]; }
    return o;
  }
  function exprArr(e, s, B, cache) {
    const n = s.date.length;
    if (typeof e === "number") return { c: e };
    const key = JSON.stringify(e); if (cache.has(key)) return cache.get(key);
    let a;
    switch (e.ind) {
      case "close": case "open": case "high": case "low": case "volume": a = s[e.ind]; break;
      case "sma": a = smaA(s.close, e.n); break;
      case "ema": a = emaA(s.close, e.n); break;
      case "rsi": a = rsiA(s.close, e.n); break;
      case "highest": a = extreme(s[e.of || "high"], e.n, true); break;
      case "lowest": a = extreme(s[e.of || "low"], e.n, false); break;
      case "ret": a = new Float64Array(n).fill(NaN); for (let i = e.n; i < n; i++) a[i] = (s.close[i] / s.close[i - e.n] - 1) * 100; break;
      case "breadth50": a = breadthA(s, B, "b50"); break;
      case "breadth200": a = breadthA(s, B, "b200"); break;
    }
    const ago = e.ago || 0, t = e.times || 1;
    if (ago || t !== 1) { const b = new Float64Array(n).fill(NaN); for (let i = ago; i < n; i++) b[i] = a[i - ago] * t; a = b; }
    const r = { a }; cache.set(key, r); return r;
  }
  const at = (x, i) => (x.a ? x.a[i] : x.c);
  function condFn(c, s, B, cache) {
    if (c.all) { const fs = c.all.map((x) => condFn(x, s, B, cache)); return (i) => fs.every((f) => f(i)); }
    if (c.any) { const fs = c.any.map((x) => condFn(x, s, B, cache)); return (i) => fs.some((f) => f(i)); }
    if (c.not) { const f = condFn(c.not, s, B, cache); return (i) => !f(i); }
    const L = exprArr(c.cmp[0], s, B, cache), R = exprArr(c.cmp[2], s, B, cache), op = c.cmp[1];
    return (i) => {
      const a = at(L, i), b = at(R, i); if (!isFinite(a) || !isFinite(b)) return false;
      if (op === ">") return a > b; if (op === ">=") return a >= b; if (op === "<") return a < b; if (op === "<=") return a <= b;
      if (i < 1) return false; const pa = at(L, i - 1), pb = at(R, i - 1); if (!isFinite(pa) || !isFinite(pb)) return false;
      return op === "crossesAbove" ? a > b && pa <= pb : a < b && pa >= pb;
    };
  }
  // Decisions use the close of day i; the fill is `lag` days later, at the open (Backtest) or at the close
  // (Portfolio: fillAt "close"). Stops and targets are measured from that fill price.
  function signals(s, rule, B, lag, fillAt) {
    const n = s.date.length, out = new Array(n).fill(null), cache = new Map();
    const entry = condFn(rule.entry, s, B, cache), none = rule.exit === "none", exit = rule.exit && !none ? condFn(rule.exit, s, B, cache) : null;
    const ts = rule.trailingStopPct ? rule.trailingStopPct / 100 : 0, sl = rule.stopLossPct ? rule.stopLossPct / 100 : 0, tp = rule.takeProfitPct ? rule.takeProfitPct / 100 : 0, mh = rule.maxHoldDays || 0;
    // checkOn "week" / "month": the buy and sell conditions are read only on the last trading day of the week or month
    // (the next bar starts a new week or month). Stops, targets and time exits are still checked every day.
    const lastOf = (i) => {
      if (!rule.checkOn) return true; if (i >= n - 1) return false;
      const a = s.date[i], b = s.date[i + 1];
      if (rule.checkOn === "month") return a.slice(0, 7) !== b.slice(0, 7);
      const da = new Date(a + "T00:00:00Z"), db = new Date(b + "T00:00:00Z");
      return db.getUTCDay() <= da.getUTCDay() || db - da >= 7 * 864e5;
    };
    let held = false, fill = 0, px = 0, peak = 0;
    for (let i = 0; i < n; i++) {
      const chk = lastOf(i);
      if (!held) { if (chk && entry(i)) { held = true; fill = Math.min(n - 1, i + lag); px = fillAt === "close" ? s.close[fill] : s.open[fill] || s.close[i]; peak = px; } out[i] = held ? 1 : 0; continue; }
      if (i < fill) { out[i] = 1; continue; }
      peak = Math.max(peak, s.close[i]);
      const off = (none || !chk ? false : exit ? exit(i) : !entry(i)) || (sl && s.close[i] <= px * (1 - sl)) || (tp && s.close[i] >= px * (1 + tp)) || (ts && s.close[i] <= peak * (1 - ts)) || (mh && i - fill >= mh);
      if (off) held = false;
      out[i] = held ? 1 : 0;
    }
    return out;
  }

  // ---------- words ----------
  const T = {
    ja: { close: "終値", open: "始値", high: "高値", low: "安値", volume: "出来高", ago: (k) => `${k}日前の`, sma: "日移動平均", ema: "日指数移動平均", rsi: "RSI", highest: (of) => `日間の${of}の最高値`, lowest: (of) => `日間の${of}の最安値`, past: "過去", ret: "日騰落率（%）", breadth50: "Breadth 50日（%）", breadth200: "Breadth 200日（%）", times: "×",
      ga: "が", ops: { ">": "より大きい", ">=": "以上", "<": "より小さい", "<=": "以下", crossesAbove: "を上抜けた", crossesBelow: "を下抜けた" },
      all: "次のすべてを満たす", any: "次のどれか1つを満たす", not: "次を満たさない", entry: "買う条件", exit: "売る条件", exitNone: "買う条件を満たさなくなったら売る", exitStops: "下の損切り・利食い・期間でだけ売る", sl: "損切り：買値から", slTail: "% 下がったら売る", tp: "利食い：買値から", tpTail: "% 上がったら売る", ts: "トレーリングストップ：買ったあとの最高値（終値）から", tsTail: "% 下がったら売る", mh: "最長保有：", mhTail: "営業日で売る", none: "なし", chk: "判定するのは", chkOpts: { day: "毎日", week: "週の最終営業日だけ", month: "月の最終営業日だけ" } },
    en: { close: "close", open: "open", high: "high", low: "low", volume: "volume", ago: (k) => `${k} days ago `, sma: "-day SMA", ema: "-day EMA", rsi: "RSI", highest: (of) => `-day highest ${of}`, lowest: (of) => `-day lowest ${of}`, past: "", ret: "-day return (%)", breadth50: "Breadth 50-day (%)", breadth200: "Breadth 200-day (%)", times: "×",
      ga: "", ops: { ">": "is above", ">=": "is at or above", "<": "is below", "<=": "is at or below", crossesAbove: "crosses above", crossesBelow: "crosses below" },
      all: "All of these", any: "Any one of these", not: "Not this", entry: "Buy when", exit: "Sell when", exitNone: "Sell when the buy condition no longer holds", exitStops: "Sell only by the stop, target or time below", sl: "Stop loss: sell", slTail: "% below the buy price", tp: "Take profit: sell", tpTail: "% above the buy price", ts: "Trailing stop: sell", tsTail: "% below the highest close since buying", mh: "Longest hold:", mhTail: "trading days", none: "none", chk: "Check the conditions", chkOpts: { day: "every day", week: "on the last trading day of each week", month: "on the last trading day of each month" } },
  };
  function num(obj, key, onChange, opts = {}) {
    const i = document.createElement("input");
    i.type = "number"; i.className = "rnum"; i.value = obj[key]; i.step = opts.step || "any"; if (opts.min != null) i.min = opts.min; if (opts.max != null) i.max = opts.max;
    i.setAttribute("aria-label", key);
    i.addEventListener("change", () => { const v = parseFloat(i.value); if (!isFinite(v)) { i.value = obj[key]; return; } obj[key] = opts.int ? Math.round(v) : v; i.value = obj[key]; onChange(); });
    return i;
  }
  function exprEl(e, holder, key, w, onChange) {
    const span = document.createElement("span"); span.className = "rexpr";
    const add = (x) => span.append(typeof x === "string" ? document.createTextNode(x) : x);
    if (typeof e === "number") { add(num(holder, key, onChange)); return span; }
    if (e.ago) { add(num(e, "ago", onChange, { int: true, min: 0, max: 250 })); add(w === T.ja ? "日前の" : " days ago "); }
    const d = IND[e.ind];
    if (e.ind === "sma" || e.ind === "ema" || e.ind === "ret") { add(num(e, "n", onChange, { int: true, min: 1, max: 400 })); add(w[e.ind]); }
    else if (e.ind === "rsi") { add("RSI("); add(num(e, "n", onChange, { int: true, min: 1, max: 400 })); add(")"); }
    else if (e.ind === "highest" || e.ind === "lowest") { if (w.past) add(w.past); add(num(e, "n", onChange, { int: true, min: 1, max: 400 })); add(w[e.ind](w[e.of] || e.of)); }
    else add(w[e.ind] || e.ind);
    if (e.times != null && e.times !== 1) { add(" " + w.times); add(num(e, "times", onChange, { min: 0.01, max: 10 })); }
    void d; return span;
  }
  function condEl(c, w, onChange) {
    const box = document.createElement("div"); box.className = "rcond";
    if (c.all || c.any || c.not) {
      const h = document.createElement("div"); h.className = "rgrp"; h.textContent = c.all ? w.all : c.any ? w.any : w.not; box.append(h);
      const ul = document.createElement("ul"); for (const x of c.all || c.any || [c.not]) { const li = document.createElement("li"); li.append(condEl(x, w, onChange)); ul.append(li); } box.append(ul); return box;
    }
    const [L, op, R] = c.cmp;
    box.append(exprEl(L, c.cmp, 0, w, onChange));
    box.append(document.createTextNode(w === T.ja ? " " + w.ga + " " : " "));
    if (w === T.en) box.append(document.createTextNode(w.ops[op] + " "));
    box.append(exprEl(R, c.cmp, 2, w, onChange));
    if (w === T.ja) box.append(document.createTextNode(" " + w.ops[op]));
    return box;
  }
  function render(rule, lang, onChange) {
    const w = lang === "en" ? T.en : T.ja, root = document.createElement("div"); root.className = "rule"; root.setAttribute("data-noi18n", "");
    const sec = (title, body) => { const d = document.createElement("div"); d.className = "rsec"; const h = document.createElement("div"); h.className = "rh2"; h.textContent = title; d.append(h, body); root.append(d); };
    sec(w.entry, condEl(rule.entry, w, onChange));
    if (rule.exit && rule.exit !== "none") sec(w.exit, condEl(rule.exit, w, onChange)); else { const p = document.createElement("div"); p.className = "rcond"; p.textContent = rule.exit === "none" ? w.exitStops : w.exitNone; sec(w.exit, p); }
    const extra = document.createElement("div"); extra.className = "rextra";
    { const p = document.createElement("div"), sel = document.createElement("select"); sel.className = "rnum rsel"; sel.setAttribute("aria-label", w.chk);
      for (const k of ["day", "week", "month"]) { const o = document.createElement("option"); o.value = k; o.textContent = w.chkOpts[k]; sel.append(o); }
      sel.value = rule.checkOn || "day";
      sel.addEventListener("change", () => { if (sel.value === "day") delete rule.checkOn; else rule.checkOn = sel.value; onChange(); });
      p.append(document.createTextNode(w.chk + " "), sel); extra.append(p); }
    const line = (a, obj, key, b, o) => { const p = document.createElement("div"); p.append(document.createTextNode(a + " "), num(obj, key, onChange, o), document.createTextNode(" " + b)); extra.append(p); };
    if (rule.stopLossPct) line(w.sl, rule, "stopLossPct", w.slTail, { min: 0.1, max: 99 });
    if (rule.takeProfitPct) line(w.tp, rule, "takeProfitPct", w.tpTail, { min: 0.1, max: 99 });
    if (rule.trailingStopPct) line(w.ts, rule, "trailingStopPct", w.tsTail, { min: 0.1, max: 99 });
    if (rule.maxHoldDays) line(w.mh, rule, "maxHoldDays", w.mhTail, { int: true, min: 1, max: 2000 });
    if (extra.childNodes.length) root.append(extra);
    return root;
  }

  // ---------- asking Claude ----------
  const SPEC = `You turn a trader's plain-language trading rule into JSON for a backtester. Reply with ONE JSON object and nothing else.

The backtester trades ONE symbol, long or cash only, on daily bars. A decision is made with the close of a day; the order fills at the open of a later day (the user sets 1-3 days). One-way costs are applied. No shorting, no position sizing, no intraday stops, no other symbols.

JSON shape:
{"rule": Rule, "summary": string, "cautions": [string], "unsupported": [string]}

Rule = {"name": short name (max 40 chars, in the user's language), "entry": Cond, "exit": Cond or null or "none", "stopLossPct": number or null, "takeProfitPct": number or null, "trailingStopPct": number or null, "maxHoldDays": integer or null, "checkOn": "day" or "week" or "month" (optional, default "day")}
- checkOn "month" means the entry and exit conditions are evaluated only on the last trading day of each month (e.g. Faber's monthly 10-month moving average rule: use sma n 200 or the month-end close vs a 10-month average approximated by sma 210); "week" means only on the last trading day of each week. Stops, targets and maxHoldDays are still checked daily. Use it whenever the user says monthly, month-end, weekly or week-end checks.
- exit null means: hold only while the entry condition is true, and sell when it stops being true (use this for "hold while ..." rules). exit "none" means: the entry is a one-day event (a breakout, a big up day, a cross) and the position is closed only by stopLossPct / takeProfitPct / trailingStopPct / maxHoldDays (at least one required). If the user gives a separate sell condition, put it in exit.
- stopLossPct / takeProfitPct are percents from the fill price, checked on closes (8 means 8%). trailingStopPct is the percent drop from the highest close since the fill.
- maxHoldDays counts trading days from the fill.

Cond is one of:
{"all": [Cond, ...]}  {"any": [Cond, ...]}  {"not": Cond}  {"cmp": [Expr, Op, Expr]}
Op: ">", ">=", "<", "<=", "crossesAbove", "crossesBelow"

Expr is a number or {"ind": Ind, "n": integer (only where needed, 1-400), "of": ..., "ago": integer days back (optional, default 0), "times": multiplier (optional)}
Ind:
- "close", "open", "high", "low", "volume" (no n)
- "sma", "ema" (n days, on closes)
- "rsi" (n days, Wilder, 0-100)
- "highest" (n days, "of": "high" or "close"), "lowest" (n days, "of": "low" or "close"). The window INCLUDES the current day, so to compare today's close with the PRIOR n-day high use {"ind":"highest","n":n,"of":"high","ago":1}.
- "ret" (percent change of close over n days, e.g. -5 means down 5%)
- "breadth50", "breadth200" (percent of S&P 500 stocks above their 50-day / 200-day average, 0-100). Only when the user asks for breadth.
Examples: price 2% above its 200-day SMA -> {"cmp":[{"ind":"close"},">",{"ind":"sma","n":200,"times":1.02}]}. RSI(2) at or below 10 -> {"cmp":[{"ind":"rsi","n":2},"<=",10]}.

Rules for you:
- Use only these parts. If the user asks for something they cannot express (fundamentals, other symbols, shorting, intraday, position sizing, news), leave it out and list it in "unsupported".
- Never look ahead: every value must be known at that day's close.
- Keep the user's numbers. When the user gives none, choose common textbook values and say so in "cautions".
- "summary": one or two sentences, in the user's language, restating the rule.
- The exits follow the exit-manager skill of Claude Trading Skills (github.com/tradermonty/claude-trading-skills): stop loss, take profit, trailing stop, time exit, regime exit (e.g. breadth or a long moving average). Suggest none the user did not ask for.
- "cautions": up to 4 short points, in the user's language, following the backtest-expert skill of Claude Trading Skills: state the edge in one sentence before trusting a result; test at least 5-10 years across bull and bear periods; punish the strategy with higher costs (1.5-2x) when it trades often; prefer parameter plateaus to one best value (try nearby numbers); beware too few trades, one-regime results, many tuned parameters and look-ahead. Breadth data is computed from today's index members (survivorship bias) and starts later than prices. Only the points that apply to this rule.`;
  function prompt(text, lang, recipe) {
    let ctx = "";
    if (recipe) {
      ctx = `\n\nThe trader started from recipe ${recipe.id} "${recipe.name}" in the idea notebook of the trade-hypothesis-ideator skill (Claude Trading Skills). Every recipe is an untested hypothesis and its thresholds are starting points. Recipe text (Japanese):
Hypothesis: ${recipe.hypothesis}
Rule: ${recipe.rule}
Requirements and pitfalls: ${recipe.requirements_and_pitfalls}
Comparator and rejection: ${recipe.comparator_and_rejection}
Design principles from the skill: keep one main hypothesis; name a control and a falsifier; say how missing or zero inputs are handled. This page tests one symbol on daily data, long only, fully invested or in cash, with the decision on the close and the fill at a later open. If the recipe needs several assets, cross-sectional ranking, fundamentals, intraday data or another series (VIX, Treasury bills, index levels), build the closest single-symbol version and list each part left out in unsupported. Put the comparator and the rejection rule in cautions, adapted to this page (for example buy and hold of the same symbol).`;
    }
    return `${SPEC}\n\nWrite name, summary, cautions and unsupported in ${lang === "en" ? "English" : "Japanese"}.${ctx}\n\nThe trader's rule:\n<<<\n${text}\n>>>`;
  }
  function parseAnswer(v) {
    if (typeof v === "string") { const m = v.match(/\{[\s\S]*\}/); if (!m) throw new Error("no JSON"); v = JSON.parse(m[0]); }
    if (!v || typeof v !== "object") throw new Error("no JSON");
    const rule = v.rule || v, errs = check(rule);
    if (errs.length) throw new Error(errs.slice(0, 3).join("; "));
    const strs = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === "string").map((x) => x.slice(0, 300)).slice(0, 6) : []);
    return { rule, summary: typeof v.summary === "string" ? v.summary.slice(0, 400) : "", cautions: strs(v.cautions), unsupported: strs(v.unsupported) };
  }

  window.RULES = { check, usesBreadth, signals, render, prompt, parseAnswer, SPEC };
})();
