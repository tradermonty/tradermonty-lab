"""Regression checks for the backtest engine, run against the synthetic SAMPLE series.
Serve this folder (python3 -m http.server 8765) and run: python3 tests/regression.py
(set CHROME=/path/to/chrome to use a specific browser binary)
Expected numbers were checked by hand by an outside reviewer on 2026-12-12."""
import os, sys
from playwright.sync_api import sync_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8765/index.html?debug"
CASES = r"""
(() => {
  const L = window.__lab, s = L.state.series.SAMPLE, out = [];
  const base = { sym: "SAMPLE", bench: "", from: "2026-12-01", to: "2026-12-11", per: "custom", cap: 100000, cost: 0, lag: 1, smaS: 2, smaL: 3, rsiN: 2, rsiB: 30, rsiX: 70, brB: 55, brX: 45, bfill: "fixed" };
  const run = (p) => L.run({ ...base, ...p }, true);
  const near = (a, b, e) => Math.abs(a - b) <= e;
  const check = (name, ok, got) => out.push({ name, ok: !!ok, got });
  // 1. buy and hold
  let r = run({ strat: "bh" });
  check("bh final value", near(r.m.fin, 101653.33, 0.01), r.m.fin);
  check("bh CAGR", near(r.m.cagr, 0.82017, 1e-4), r.m.cagr);
  check("bh max drawdown", near(r.m.mdd, -0.019687, 1e-5), r.m.mdd);
  check("bh Sharpe", near(r.m.sharpe, 3.5509, 1e-3), r.m.sharpe);
  check("bh time in market = 100%", near(r.res.exposure, 1, 1e-12), r.res.exposure);
  check("bh vs itself is not a win", L.vsBhNotes(r.p, r.res, r.m, r.mb)[0].startsWith("この戦略は買い持ちそのもの"), L.vsBhNotes(r.p, r.res, r.m, r.mb)[0]);
  r = run({ strat: "bh", to: "2026-12-02" });
  check("bh one fill day = 100%", near(r.res.exposure, 1, 1e-12), r.res.exposure);
  // 2. SMA 2/3, 100 bps, 10M
  r = run({ strat: "sma", cap: 1e7, cost: 100 });
  check("sma final value", near(r.m.fin, 9868055.65, 0.05), r.m.fin);
  check("sma fills", JSON.stringify(r.res.trades.map((t) => [t.in, t.out.slice(0, 10)])) === JSON.stringify([["2026-12-03", "2026-12-04"], ["2026-12-09", "2026-12-11"]]), r.res.trades.map((t) => t.in + ">" + t.out));
  for (const [lag, want] of [[2, ["2026-12-04", "2026-12-07", "2026-12-10"]], [3, ["2026-12-07", "2026-12-08", "2026-12-11"]]]) {
    const t = run({ strat: "sma", cap: 1e7, cost: 100, lag }).res.trades;
    check(`sma lag ${lag} fills`, JSON.stringify([t[0].in, t[0].out, t[1].in]) === JSON.stringify(want), [t[0].in, t[0].out, t[1] && t[1].in]);
  }
  // 3. RSI 2 (30/70), 100 bps
  r = run({ strat: "rsi", cost: 100 });
  const t = r.res.trades[0];
  check("rsi fills", t && t.in === "2026-12-03" && t.out === "2026-12-09" && near(t.pin, 993.18, 0.005) && near(t.pout, 1004.11, 0.005), t);
  check("rsi trade return", near(t.ret, 1004.11 * 0.99 / (993.18 * 1.01) - 1, 1e-9), t.ret);
  // 4. fixed benchmark does not move with the strategy's lag
  const b1 = run({ strat: "sma", lag: 1 }).mb.fin, b3 = run({ strat: "sma", lag: 3 }).mb.fin, b3m = run({ strat: "sma", lag: 3, bfill: "matched" }).mb.fin;
  check("fixed benchmark", near(b1, b3, 1e-6), [b1, b3]);
  check("matched benchmark", near(b3m, 103597, 1), b3m);
  // 5. equity reconstructs from the daily log
  r = run({ strat: "sma", cap: 1e7, cost: 100 });
  const ok = r.res.log.every((L2, k) => near(L2.cash + L2.sh * s.close[s.date.indexOf(r.res.dates[k])], r.res.eq[k], 1e-6));
  check("daily log matches equity", ok, null);
  // 7. dividends in the single-symbol engine: $5 a share on 2026-12-04, reinvested at that close
  L.state.meta.SAMPLE.basis = "price"; // pretend SAMPLE is price-only data with a dividend history
  L.state.divs.SAMPLE = { divs: [["2026-12-04", 5]] };
  const c = (d) => s.close[s.date.indexOf(d)], o = (d) => s.open[s.date.indexOf(d)];
  r = run({ strat: "bh", div: true });
  const want = (100000 / o("2026-12-02")) * (1 + 5 / c("2026-12-04")) * c("2026-12-11");
  check("bh with dividend reinvested", near(r.m.fin, want, 1e-6), [r.m.fin, want]);
  check("bh dividend cash", near(r.res.divs[0].cash, (100000 / o("2026-12-02")) * 5, 1e-6), r.res.divs);
  check("benchmark gets the dividend too", near(r.mb.fin, want, 1e-6), r.mb.fin);
  r = run({ strat: "bh", div: false });
  check("dividends off = price only", near(r.m.fin, 101653.33, 0.01), r.m.fin);
  r = run({ strat: "sma", cap: 1e7, cost: 100, div: true });
  check("held at the close before the ex-date, sold at the open: dividend kept as cash", r.res.divs.length === 1 && near(r.res.log[r.res.dates.indexOf("2026-12-04")].cash - r.res.log[r.res.dates.indexOf("2026-12-03")].sh * 5, r.res.trades[0].pout * r.res.log[r.res.dates.indexOf("2026-12-03")].sh * 0.99, 1e-3), r.res.divs);
  L.state.divs.SAMPLE = { divs: [["2026-12-07", 5]] };
  r = run({ strat: "sma", cap: 1e7, cost: 100, div: true });
  check("strategy in cash on ex-date gets nothing", r.res.divs.length === 0 && near(r.m.fin, 9868055.65, 0.05), [r.res.divs.length, r.m.fin]);
  delete L.state.divs.SAMPLE; L.state.meta.SAMPLE.basis = "sample";
  // 6. portfolio of SAMPLE 100%, 2026-11-02 to 2026-12-11 (reviewer's check)
  const pfc = { legs: [{ sym: "SAMPLE", w: 100 }], rebal: "none", reinvest: true, bench: "", cap: 100000, cost: 0, from: "2026-11-02", to: "2026-12-11", timing: { src: "" } };
  const P = L.PF, keep = P.cfg;
  P.cfg = pfc; let x = L.pfRun();
  check("pf final value, 0 bps", near(x.m.fin, 102389.56, 0.01), x.m.fin);
  check("pf Sharpe, 0 bps (30 returns incl. day one)", near(x.m.sharpe, 1.2128, 1e-3), x.m.sharpe);
  P.cfg = { ...pfc, cost: 100 }; x = L.pfRun();
  check("pf buy cost like single engine (cap / 1.01)", near(x.m.fin, 102389.56 / 1.01, 0.05), x.m.fin);
  check("pf Sharpe includes day-one cost", near(x.m.sharpe, 0.7287, 1e-3), x.m.sharpe);
  P.cfg = { ...pfc, cost: 5 }; x = L.pfRun();
  check("pf Sharpe, 5 bps", near(x.m.sharpe, 1.1888, 1e-3), x.m.sharpe);
  check("pf final value, 5 bps", near(x.m.fin, 102338.39, 0.01), x.m.fin);
  P.cfg = { ...pfc, to: "2026-11-30" }; x = L.pfRun();
  check("pf needs 30 trading days", x === null, x && x.r.dates.length);
  P.cfg = keep;
  check("SAMPLE dividends count as known", L.divState("SAMPLE") === "none", L.divState("SAMPLE"));
  // 8. code review 2026-12-12 (R01-R07)
  const D = s.date.filter((d) => d >= "2025-01-02" && d <= "2025-02-28");
  const mk = (cl) => ({ date: D.slice(), open: cl.slice(), high: cl.slice(), low: cl.slice(), close: cl.slice(), volume: D.map(() => 0) });
  const put = (sym, cl, basis) => { L.state.series[sym] = mk(cl); L.state.meta[sym] = { basis }; };
  const base2 = { rebal: "none", reinvest: true, bench: "", cap: 100000, cost: 0, from: "", to: "", timing: { src: "" } };
  // R01: the comparison symbol is plain buy and hold even when a timing rule keeps the portfolio in cash
  put("DN", D.map((_, i) => 100 - i * 0.3), "price"); L.state.divs.DN = { divs: [] };
  L.state.rules.push({ id: "rule:never", name: "never", rule: { name: "never", entry: { cmp: [{ ind: "close" }, "<", 0] }, exit: null } });
  P.cfg = { ...base2, legs: [{ sym: "DN", w: 100 }], bench: "DN", timing: { src: "rule:never", sigSym: "", lag: 1 } }; x = L.pfRun();
  const lastDN = L.state.series.DN.close[D.length - 1], firstDN = L.state.series.DN.close[0];
  check("R01 portfolio sits in cash", near(x.m.fin, 100000, 1e-6), x.m.fin);
  check("R01 benchmark is buy and hold", near(x.bn.eq[x.bn.eq.length - 1], 100000 * lastDN / firstDN, 1e-6), x.bn.eq[x.bn.eq.length - 1]);
  L.state.rules = L.state.rules.filter((q) => q.id !== "rule:never");
  // R02: dividend-adjusted prices never get dividends added again
  put("ADJ", D.map(() => 100), "adj"); L.state.divs.ADJ = { divs: [[D[10], 2]] };
  P.cfg = { ...base2, legs: [{ sym: "ADJ", w: 100 }] }; x = L.pfRun();
  check("R02 adjusted prices: no double count (portfolio)", near(x.m.fin, 100000, 1e-6), x.m.fin);
  check("R02 adjusted prices: no double count (backtest)", L.divState("ADJ") === "adj", L.divState("ADJ"));
  put("UNK", D.map(() => 100), "unk");
  check("R02 unknown basis is not 'ok'", L.divState("UNK") === "unknown", L.divState("UNK"));
  // R07: dividends taken as cash still count in the total-return figure
  put("PAY", D.map(() => 100), "price"); L.state.divs.PAY = { divs: [[D[10], 2]] };
  P.cfg = { ...base2, legs: [{ sym: "PAY", w: 100 }], reinvest: false }; x = L.pfRun();
  check("R07 value excludes paid dividends", near(x.m.fin, 100000, 1e-6), x.m.fin);
  check("R07 total return includes them", near(x.mt.fin, 102000, 1e-6), x.mt.fin);
  // R05: rebalancing cost is charged on the trades actually made
  put("AAA", D.map((d) => (d.slice(0, 7) === "2025-01" && D.indexOf(d) < D.findIndex((q) => q.slice(0, 7) === "2025-02") - 1 ? 100 : 200)), "price"); L.state.divs.AAA = { divs: [] };
  put("BBB", D.map(() => 100), "price"); L.state.divs.BBB = { divs: [] };
  P.cfg = { ...base2, legs: [{ sym: "AAA", w: 80 }, { sym: "BBB", w: 20 }], rebal: "month", cost: 100 }; x = L.pfRun();
  const a0 = 80000 / 1.01 / 100, b0 = 20000 / 1.01 / 100, A = a0 * 200, B = b0 * 100, v0 = A + B;
  let tv = v0; for (let k = 0; k < 100; k++) tv = v0 - 0.01 * (Math.abs(0.8 * tv - A) + Math.abs(0.2 * tv - B));
  check("R05 rebalance cost on traded amount", near(x.m.fin, tv, 1e-6), [x.m.fin, tv]);
  P.cfg = keep;
  // R04: in the portfolio (fills at the close) stops are measured from the close fill price
  const S4 = { date: ["2025-01-02", "2025-01-03", "2025-01-06", "2025-01-07", "2025-01-08"], open: [101, 100, 105, 80, 80], high: [101, 120, 105, 80, 80], low: [101, 100, 105, 80, 80], close: [101, 120, 105, 80, 80], volume: [0, 0, 0, 0, 0] };
  const R4 = { name: "s", entry: { cmp: [{ ind: "close" }, ">", 0] }, exit: "none", stopLossPct: 10 };
  check("R04 stop from close fill", window.RULES.signals(S4, R4, null, 1, "close")[2] === 0, window.RULES.signals(S4, R4, null, 1, "close"));
  check("R04 stop from open fill (Backtest) unchanged", window.RULES.signals(S4, R4, null, 1)[2] === 1, window.RULES.signals(S4, R4, null, 1));
  for (const k of ["DN", "ADJ", "UNK", "PAY", "AAA", "BBB"]) { delete L.state.series[k]; delete L.state.meta[k]; delete L.state.divs[k]; }
  return out;
})()
"""
R03 = r"""
(async () => {
  const L = window.__lab, out = [], keep = L.state.mcp;
  const tryWith = async (answer) => { L.state.mcp = { callTool: async () => answer }; delete L.state.divs.ZZZ; try { await L.loadDividends("ZZZ"); return L.state.divs.ZZZ ? "saved " + JSON.stringify(L.state.divs.ZZZ.divs) : "none"; } catch (e) { return "threw"; } };
  out.push({ name: "R03 isError answer is a failure", ok: (await tryWith({ isError: true, content: [{ type: "text", text: "Fetch failed" }] })) === "threw" });
  out.push({ name: "R03 answer without a list is a failure", ok: (await tryWith({ content: [{ type: "text", text: "hello" }] })) === "threw" });
  const empty = await tryWith({ content: [{ type: "text", text: "[]" }] });
  out.push({ name: "R03 empty list = no dividends", ok: empty === "saved []", got: empty });
  const one = await tryWith({ content: [{ type: "text", text: JSON.stringify([{ symbol: "ZZZ", date: "2025-03-01", adjDividend: 0.5 }]) }] });
  out.push({ name: "R03 normal answer parsed", ok: one === 'saved [["2025-03-01",0.5]]', got: one });
  const nf = await tryWith({ content: [{ type: "text", text: JSON.stringify({ status: "not_found", endpoint: "dividends-company", provided: 'symbol="ZZZ"', message: "No data returned" }) }] });
  out.push({ name: "R03 connector not_found = no dividends (GLD)", ok: nf === "saved []", got: nf });
  const other = await tryWith({ content: [{ type: "text", text: JSON.stringify({ status: "error", message: "rate limit" }) }] });
  out.push({ name: "R03 other status is still a failure", ok: other === "threw", got: other });
  L.state.mcp = keep; delete L.state.divs.ZZZ;
  return out;
})()
"""
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get("CHROME")) if os.environ.get("CHROME") else p.chromium.launch()
    pg = b.new_page()
    pg.goto(URL)
    pg.wait_for_function("window.__lab && window.__lab.state.series.SAMPLE", timeout=60000)
    res = pg.evaluate(CASES)
    res += pg.evaluate(R03)
    b.close()
bad = [r for r in res if not r["ok"]]
for r in res:
    print(("PASS " if r["ok"] else "FAIL ") + r["name"] + ("" if r["ok"] else f"  got {r['got']}"))
print(f"{len(res) - len(bad)}/{len(res)} passed")
sys.exit(1 if bad else 0)
