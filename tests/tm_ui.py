"""Screen checks for the TM-001 allocation card, with synthetic prices, dividends and breadth (no FMP, no real data).
Serve this folder (python3 -m http.server 8765) and run: python3 tests/tm_ui.py [URL] [screenshot dir]
(set CHROME=/path/to/chrome to use a specific browser binary)"""
import json, os, sys
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8765/index.html?debug"
SHOTS = sys.argv[2] if len(sys.argv) > 2 else ""

# Synthetic data: 320 weekdays, deterministic paths, breadth swinging through both states, one missing week-end value.
INJECT = r"""
(() => {
  const L = window.__lab, st = L.state, days = [];
  let t = Date.UTC(2025, 0, 6);
  while (days.length < 320) { const d = new Date(t), w = d.getUTCDay(); if (w && w !== 6) days.push(d.toISOString().slice(0, 10)); t += 864e5; }
  const mk = (p0, drift, amp, per) => { const o = [], c = []; let p = p0; days.forEach((d, i) => { const op = p * (1 + amp * Math.sin(i / per) / 50); p = op * (1 + drift + amp * Math.cos(i / (per * 0.7)) / 60); o.push(+op.toFixed(4)); c.push(+p.toFixed(4)); }); return { date: days.slice(), open: Float64Array.from(o), close: Float64Array.from(c), high: Float64Array.from(c), low: Float64Array.from(o), volume: new Float64Array(days.length) }; };
  const S = { QLD: mk(80, 0.0012, 3, 9), GLD: mk(180, 0.0004, 1, 13), BIL: mk(91.5, 0.00015, 0.01, 30), QQQ: mk(400, 0.0007, 1.5, 9) };
  const now = Date.now();
  for (const [k, v] of Object.entries(S)) { st.series[k] = v; st.meta[k] = { basis: "price", source: "synthetic test data", updated: now, saved: false }; }
  const ex = (step, off, amt) => days.filter((d, i) => i % step === off).map((d) => [d, amt]);
  st.divs.QLD = { divs: ex(63, 40, 0.05), saved: now }; st.divs.GLD = { divs: [], saved: now };
  st.divs.BIL = { divs: ex(21, 3, 0.35), saved: now }; st.divs.QQQ = { divs: ex(63, 50, 0.6), saved: now };
  const rows = days.map((d, i) => ({ date: d, b200: i === 104 ? null : +(50 + 20 * Math.sin(i / 25)).toFixed(2), b50: 50 }));
  const m = new Map(rows.map((r) => [r.date, { b200: r.b200, b50: r.b50 }]));
  st.breadth = { map: m, dates: days.slice(), first: days[0], last: days[days.length - 1] };
  window.__days = days;
  return days.length;
})()
"""

def main():
    out = []
    def check(name, ok, got=""):
        out.append({"name": name, "ok": bool(ok), "got": got})
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=os.environ.get("CHROME")) if os.environ.get("CHROME") else p.chromium.launch()
        pg = b.new_page(viewport={"width": 1280, "height": 900})
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(URL + ("&" if "?" in URL else "?") + "lang=ja")
        pg.wait_for_function("window.__lab && window.__lab.state.series.SAMPLE", timeout=60000)
        pg.evaluate("window.__lab.cardsLoad()")
        ids = pg.evaluate("window.__lab.CARDS.data.map(c => c.id)")
        check("9 official cards (8 existing + TM-001)", len(ids) == 9 and ids[-1] == "tm-001", ids)
        check("existing 8 cards kept in order", ids[:8] == ["breadth-timing", "sma-trend-filter", "rsi2-pullback", "faber-10m-sma", "connors-double-7s", "breadth50-washout", "52w-high-breakout", "rsi14-contrarian"], ids[:8])
        check("TM-001 has no rule (no placeholder)", pg.evaluate("!('rule' in window.__lab.CARDS.data.find(c => c.id === 'tm-001'))"))
        # list
        pg.click("#t-cards")
        tiles = pg.locator("#cards-root [data-card]")
        check("list shows 9 tiles", tiles.count() == 9, tiles.count())
        tm = pg.locator('#cards-root [data-card="tm-001"]')
        check("TM-001 tile: status, category, no numbers", "教育用・検証前" in tm.inner_text() and "動的資産配分" in tm.inner_text() and tm.locator(".cnum").count() == 0, tm.inner_text())
        pg.click('#cards-root [data-cf="educational"]')
        check("educational filter shows only TM-001", pg.locator("#cards-root [data-card]").count() == 1)
        pg.click('#cards-root [data-cf="all"]')
        # detail
        tm.click()
        det = pg.locator("#cards-root")
        check("detail: question and rule table from the definition", "QLDと金を半分ずつ持つ場合と比べて" in det.inner_text() and det.locator(".tmrule tr").count() == 4 and "25%" in det.locator(".tmrule").inner_text())
        check("detail: no single-symbol buttons", det.locator("[data-card-bt],[data-card-build],[data-myc-fork]").count() == 0)
        check("detail: Test in Portfolio button", det.locator("[data-tm-open]").count() == 1)
        if SHOTS: pg.screenshot(path=f"{SHOTS}/tm-card-ja.png", full_page=True)
        pg.evaluate("I18N.setLang('en')")
        check("detail in English", "Test in Portfolio" in det.inner_text() and "Educational · Untested" in det.inner_text() and "Does shifting half the QLD allocation" in det.inner_text())
        if SHOTS: pg.screenshot(path=f"{SHOTS}/tm-card-en.png", full_page=True)
        pg.evaluate("I18N.setLang('ja')")
        # manual portfolio: TM-001 is not a timing rule candidate
        pg.click("#t-pf")
        before = pg.evaluate("JSON.stringify(window.__lab.PF.cfg)")  # after the manual form has filled its defaults
        opts = pg.eval_on_selector_all("#pf-tm option", "o => o.map(x => x.value)")
        check("timing select: single-symbol cards only", "card:tm-001" not in opts and "card:breadth-timing" in opts, opts)
        # data missing state
        pg.evaluate("window.__lab.CARDS.open = null"); pg.click("#t-cards"); pg.click('#cards-root [data-card="tm-001"]'); pg.click("[data-tm-open]")
        pg.wait_for_selector(".tmform")
        check("TM mode: run disabled while data is missing", pg.is_disabled("#tm-run"))
        check("TM mode: missing symbols named with fetch buttons", pg.locator(".tmdata [data-pf-fetch]").count() >= 3, pg.locator(".tmdata").inner_text())
        check("TM mode: manual-only controls hidden", pg.locator("#pf-tm,[name=pf-rebal],[data-pf-asym],#pf-run").count() == 0)
        if SHOTS: pg.screenshot(path=f"{SHOTS}/tm-missing-ja.png", full_page=True)
        pg.evaluate("I18N.setLang('en')")
        if SHOTS: pg.screenshot(path=f"{SHOTS}/tm-missing-en.png", full_page=True)
        pg.evaluate("I18N.setLang('ja')")
        # synthetic data
        pg.evaluate(INJECT); pg.evaluate("window.__lab.renderPf()")
        check("TM mode: run enabled with complete data", not pg.is_disabled("#tm-run"), pg.locator(".tmdata").inner_text())
        pg.click("#tm-run"); pg.wait_for_selector(".tmcmp", timeout=10000)
        res = pg.locator("#pf-res")
        check("comparison: TM-001, control, QQQ and difference rows", res.locator(".tmcmp tbody tr").count() == 4, res.locator(".tmcmp").inner_text())
        check("result labeled as an estimate on this device", "この端末での試算" in res.inner_text())
        check("missing week-end value flagged as data incomplete", "データ不完全" in res.inner_text() and res.locator(".tmlog tr.skip").count() == 1)
        nweek = pg.evaluate("window.__lab.PF.tmLast.r.model.weekly.length")
        check("weekly log has every rebalance week", res.locator(".tmlog tbody tr").count() == nweek, nweek)
        both = pg.evaluate("(() => { const r = window.__lab.PF.tmLast.r; return [r.model.riskOffWeeks, r.model.changes, r.model.trades]; })()")
        check("both states occur; state changes counted apart from trades", both[0] > 0 and both[1] > 0 and both[2] > both[1], both)
        check("card status stays educational after a run", pg.evaluate("window.__lab.CARDS.data.find(c => c.id === 'tm-001').status") == "educational")
        if SHOTS: pg.screenshot(path=f"{SHOTS}/tm-compare-ja.png", full_page=True)
        pg.evaluate("I18N.setLang('en')")
        check("language switch keeps the result", res.locator(".tmcmp").count() == 1 and "Estimate on this device" in res.inner_text())
        check("language switch keeps the settings", pg.input_value("#tm-cost") == "5")
        if SHOTS: pg.screenshot(path=f"{SHOTS}/tm-compare-en.png", full_page=True)
        pg.evaluate("I18N.setLang('ja')")
        # rerun
        pg.click("#tm-run"); pg.wait_for_selector(".tmcmp")
        check("rerun shows the result again", res.locator(".tmcmp").count() == 1)
        # CSV
        pg.evaluate("window.__lab.state.dl = { save: async ({ filename, data }) => { window.__dl = { filename, text: await data.text() }; } }")
        pg.click('[data-tm-csv="daily"]'); pg.wait_for_function("window.__dl")
        dl = pg.evaluate("window.__dl")
        head = dl["text"].split("\n")[1].split(",")
        want = ["date", "tm001_value", "tm001_drawdown", "shares_QLD", "shares_GLD", "shares_BIL", "cash", "weight_QLD", "weight_GLD", "weight_BIL", "dividends", "cost"]
        check("daily CSV columns", dl["filename"].startswith("tm-001-daily-") and head[:12] == want, head)
        pg.evaluate("window.__dl = null"); pg.click('[data-tm-csv="weekly"]'); pg.wait_for_function("window.__dl")
        wk = pg.evaluate("window.__dl")["text"].split("\n")
        check("weekly CSV columns and rows", wk[0].startswith("decided,b200,state,skipped,filled,value_before,before_QLD") and len(wk) == nweek + 1, wk[0])
        # bad inputs: each clears the previous result and blocks the run
        bad_cases = [
            ("dividend-adjusted CSV", "window.__lab.state.meta.QLD.basis = 'adj'", "window.__lab.state.meta.QLD.basis = 'price'"),
            ("unknown-basis CSV", "window.__lab.state.meta.GLD.basis = 'unk'", "window.__lab.state.meta.GLD.basis = 'price'"),
            ("BIL dividends not fetched", "window.__keep = window.__lab.state.divs.BIL; delete window.__lab.state.divs.BIL", "window.__lab.state.divs.BIL = window.__keep"),
            ("BIL dividends empty", "window.__keep = window.__lab.state.divs.BIL; window.__lab.state.divs.BIL = { divs: [], saved: Date.now() }", "window.__lab.state.divs.BIL = window.__keep"),
            ("dividend fetch error", "window.__lab.PF.divErr.QLD = 'Fetch failed'", "delete window.__lab.PF.divErr.QLD"),
            ("stale dividend cache", "window.__lab.state.divs.GLD.saved = Date.now() - 10 * 864e5", "window.__lab.state.divs.GLD.saved = Date.now()"),
        ]
        for name, brk, fix in bad_cases:
            pg.evaluate(brk); pg.evaluate("window.__lab.renderPf()")
            dis = pg.is_disabled("#tm-run")
            pg.evaluate("window.__lab.tmGo()")
            check(f"bad input blocked: {name}", dis and pg.evaluate("window.__lab.PF.tmLast") is None and res.locator(".tmcmp").count() == 0 and res.locator(".tmfail").count() == 1, res.inner_text()[:200])
            pg.evaluate(fix); pg.evaluate("window.__lab.renderPf()")
            pg.click("#tm-run"); pg.wait_for_selector(".tmcmp")
        # gap in one ETF only
        pg.evaluate("(() => { const s = window.__lab.state.series.GLD; window.__keep = s; const k = (a) => Array.from(a).filter((x, i) => i !== 150); window.__lab.state.series.GLD = { date: s.date.filter((x, i) => i !== 150), open: k(s.open), close: k(s.close) }; })()")
        pg.evaluate("window.__lab.renderPf()"); pg.click("#tm-run"); pg.wait_for_selector(".tmfail")
        check("bad input blocked: one-sided gap", "GLD: no price on" in res.inner_text() and pg.evaluate("window.__lab.PF.tmLast") is None)
        pg.evaluate("window.__lab.state.series.GLD = window.__keep; window.__lab.renderPf()")
        # 29 trading days
        d = pg.evaluate("window.__days")
        pg.fill("#tm-from", d[100]); pg.dispatch_event("#tm-from", "change")
        pg.fill("#tm-to", d[100 + 28]); pg.dispatch_event("#tm-to", "change")
        pg.click("#tm-run"); pg.wait_for_selector(".tmfail, .tmcmp")
        txt = res.inner_text()
        check("short period (under 30 days) blocked", "30" in txt and res.locator(".tmcmp").count() == 0, txt[:200])
        check("preset change is shown", "公式プリセットから変更" in pg.locator(".tmform").inner_text())
        pg.click("[data-tm-preset]")
        check("reset to preset", pg.input_value("#tm-from") == "" and pg.input_value("#tm-cost") == "5")
        # QQQ missing: main comparison unchanged
        pg.click("#tm-run"); pg.wait_for_selector(".tmcmp")
        fin = pg.evaluate("window.__lab.PF.tmLast.r.model.eq.slice(-1)[0]")
        pg.evaluate("window.__keepQ = window.__lab.state.series.QQQ; delete window.__lab.state.series.QQQ; window.__lab.renderPf()")
        pg.click("#tm-run"); pg.wait_for_selector(".tmcmp")
        check("QQQ missing: only that series left out", res.locator(".tmcmp tbody tr").count() == 3 and abs(pg.evaluate("window.__lab.PF.tmLast.r.model.eq.slice(-1)[0]") - fin) < 1e-9)
        pg.evaluate("window.__lab.state.series.QQQ = window.__keepQ")
        # back to the manual portfolio
        pg.click("[data-tm-back]")
        after = pg.evaluate("JSON.stringify(window.__lab.PF.cfg)")
        check("back to the manual portfolio, settings unchanged", pg.locator("#pf-run").count() == 1 and after == before, [before, after])
        # single-symbol card still works
        pg.evaluate("window.__lab.CARDS.open = null"); pg.click("#t-cards"); pg.click('#cards-root [data-card="breadth-timing"]')
        check("single-symbol card detail unchanged", pg.locator("#cards-root [data-card-bt]").count() == 1)
        check("no page errors", not errs, errs)
        b.close()
    bad = [r for r in out if not r["ok"]]
    for r in out:
        print(("PASS " if r["ok"] else "FAIL ") + r["name"] + ("" if r["ok"] else f"  got {r['got']}"))
    print(f"{len(out) - len(bad)}/{len(out)} passed")
    sys.exit(1 if bad else 0)

if __name__ == "__main__":
    main()
