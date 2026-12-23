"""Ake canary.6 -> canary.7 store migration: transient failure, partial copy, retries never write twice.

Usage: python3 tests/migration.py [base_url]   (base_url serves this repo, default http://localhost:8765/)
Set CHROME to a Chromium binary if Playwright's own is not installed. Uses a fresh browser profile.
"""
import os, sys, tempfile, shutil
from playwright.sync_api import sync_playwright

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8765/").rstrip("/") + "/"
APP = BASE + "?debug"
FAIL_ONCE = """(() => {
  const P = FileSystemDirectoryHandle.prototype, orig = P.getDirectoryHandle;
  P.getDirectoryHandle = function (name, opts) {
    const n = Number(localStorage.getItem("test-fail-legacy") || 0);
    if (name === "cts-lab" && localStorage.getItem("test-barrier") === "1") {
      localStorage.setItem("test-arrived", String(Number(localStorage.getItem("test-arrived") || 0) + 1));
      return new Promise((ok) => { const iv = setInterval(() => { if (localStorage.getItem("test-release") === "1") { clearInterval(iv); ok(orig.call(this, name, opts)); } }, 50); });
    }
    if (name === "cts-lab" && n > 0) { localStorage.setItem("test-fail-legacy", String(n - 1)); return Promise.reject(new DOMException("injected", "UnknownError")); }
    return orig.call(this, name, opts);
  };
})();"""
SEED = """async () => {
  globalThis.__akeWorkerMode = "shared";
  const { Store } = await import("/ake-legacy/index-classic.js");
  const s = await Store.open({ directory: "cts-lab" });
  const t = {
    p: await s.table("prices", { symbol: "string", date: "string", open: "float64", high: "float64", low: "float64", close: "float64", volume: "float64" }),
    m: await s.table("symbols", { symbol: "string", basis: "string", source: "string", updated_ms: "float64" }),
    b: await s.table("breadth", { date: "string", b200: "float64?", b50: "float64?" }),
    e: await s.table("experiments", { id: "string", saved_ms: "float64", json: "string" }),
  };
  const f = (a) => Float64Array.from(a);
  t.p.appendBatch({ symbol: ["TST","TST","TST","AAA","AAA"], date: ["2020-01-02","2020-01-03","2020-01-06","2020-01-02","2020-01-03"], open: f([1,2,3,4,5]), high: f([1,2,3,4,5]), low: f([1,2,3,4,5]), close: f([1,2,3,4,5]), volume: f([0,0,0,0,0]) });
  t.m.append({ symbol: "TST", basis: "adj", source: "test", updated_ms: 1 });
  t.m.append({ symbol: "AAA", basis: "adj", source: "test", updated_ms: 1 });
  t.b.appendBatch({ date: ["2020-01-02","2020-01-03"], b200: [55, 60], b50: [40, null] });
  t.e.append({ id: "rule:mig1", saved_ms: 1, json: JSON.stringify({ name: "migrated rule" }) });
  t.e.append({ id: "div:TST", saved_ms: 2, json: JSON.stringify({ sym: "TST", divs: [] }) });
  await s.commit(); await s.close();
}"""
COUNTS = """async () => { const st = window.__lab.state, rd = async (n) => await st.store.read(n);
  const [p, m, b, e] = await Promise.all(["prices","symbols","breadth","experiments"].map(rd));
  const key = (r) => r.symbol + "|" + r.date;
  return { prices: p.length, pricesUnique: new Set(p.map(key)).size, symbols: m.length, breadth: b.length, exps: e.length,
    expIds: e.map((r) => r.id).sort(), flag: localStorage.getItem("cts-ake-v2-migrated"), err: st.migrateErr || null }; }"""

res = []
def check(name, ok, got=""):
    res.append(ok); print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"  got {got}"))

prof = tempfile.mkdtemp(prefix="mig-")
try:
    with sync_playwright() as p:
        kw = {"executable_path": os.environ["CHROME"]} if os.environ.get("CHROME") else {}
        ctx = p.chromium.launch_persistent_context(prof, args=["--proxy-bypass-list=localhost"], **kw)
        ctx.add_init_script(FAIL_ONCE)
        pg = ctx.new_page()
        def load():
            pg.goto(APP)
            pg.wait_for_function("window.__lab && window.__lab.state.backend === 'ake'", timeout=90000)
            pg.wait_for_function("window.__lab.state.migrateErr !== undefined", timeout=60000)
            return pg.evaluate(COUNTS)
        pg.goto(BASE + "ake-legacy/LICENSE.txt"); pg.evaluate(SEED)
        pg.evaluate("localStorage.setItem('test-fail-legacy', '1')")

        c = load()
        check("transient OPFS error is surfaced", bool(c["err"]) and "UnknownError" in c["err"], c)
        check("no migration flag after a failure", c["flag"] is None, c)
        check("nothing copied after the failure", (c["prices"], c["symbols"], c["breadth"], c["exps"]) == (0, 0, 0, 0), c)

        # simulate a partial earlier copy: TST and one record already in the new store, no marker
        pg.evaluate("""async () => { const st = window.__lab.state, f = (a) => Float64Array.from(a);
          st.t.prices.appendBatch({ symbol: ["TST","TST","TST"], date: ["2020-01-02","2020-01-03","2020-01-06"], open: f([1,2,3]), high: f([1,2,3]), low: f([1,2,3]), close: f([1,2,3]), volume: f([0,0,0]) });
          st.t.meta.append({ symbol: "TST", basis: "adj", source: "test", updated_ms: 1 });
          st.t.exps.append({ kind: "rule", id: "rule:mig1", saved_ms: 1, json: JSON.stringify({ name: "migrated rule" }) });
          await st.store.commit(); }""")
        c = load()
        check("retry migrates after the failure", c["err"] is None and c["flag"] is not None, c)
        check("all four tables complete", (c["prices"], c["symbols"], c["breadth"]) == (5, 2, 2) and c["expIds"] == ["div:TST", "rule:mig1", "sys:ake-v2-migrated"], c)
        check("no duplicate price rows", c["pricesUnique"] == c["prices"], c)

        c2 = load()
        check("reload does not copy again", {k: c2[k] for k in ("prices", "symbols", "breadth", "exps")} == {k: c[k] for k in ("prices", "symbols", "breadth", "exps")}, c2)
        pg.evaluate("localStorage.removeItem('cts-ake-v2-migrated')")
        c3 = load()
        check("lost localStorage flag: marker in the store prevents a second copy", {k: c3[k] for k in ("prices", "symbols", "breadth", "exps")} == {k: c[k] for k in ("prices", "symbols", "breadth", "exps")} and c3["flag"] is not None, c3)
        check("migration marker is not shown as an experiment", pg.evaluate("window.__lab.state.exps.every((x) => !String(x.id).startsWith('sys:'))"))
        ctx.close()
finally:
    shutil.rmtree(prof, ignore_errors=True)

# Two tabs opening the new store for the first time at the same moment: exactly one copy, one marker.
prof = tempfile.mkdtemp(prefix="mig2-")
try:
    with sync_playwright() as p:
        kw = {"executable_path": os.environ["CHROME"]} if os.environ.get("CHROME") else {}
        ctx = p.chromium.launch_persistent_context(prof, args=["--proxy-bypass-list=localhost"], **kw)
        ctx.add_init_script(FAIL_ONCE)
        a = ctx.new_page()
        a.goto(BASE + "ake-legacy/LICENSE.txt"); a.evaluate(SEED)
        a.evaluate("localStorage.setItem('test-barrier', '1')")
        b = ctx.new_page()
        a.goto(APP); b.goto(APP)
        a.wait_for_function("Number(localStorage.getItem('test-arrived') || 0) >= 1", timeout=90000)
        a.wait_for_timeout(5000)  # give the second tab every chance to reach the legacy lookup too
        arrived = a.evaluate("Number(localStorage.getItem('test-arrived'))")
        check("second tab waits for the migration lock", arrived == 1, arrived)
        a.evaluate("localStorage.setItem('test-release', '1')")
        for pg in (a, b):
            pg.wait_for_function("window.__lab && window.__lab.state.backend === 'ake' && window.__lab.state.migrateErr !== undefined", timeout=90000)
        errs = [pg.evaluate("window.__lab.state.migrateErr") for pg in (a, b)]
        check("no migration error in either tab", errs == [None, None], errs)
        a.reload(); a.wait_for_function("window.__lab && window.__lab.state.backend === 'ake' && window.__lab.state.migrateErr !== undefined", timeout=90000)
        c = a.evaluate(COUNTS)
        check("two tabs: one row per key", (c["prices"], c["pricesUnique"], c["symbols"], c["breadth"]) == (5, 5, 2, 2), c)
        check("two tabs: exactly one marker", c["expIds"] == ["div:TST", "rule:mig1", "sys:ake-v2-migrated"], c)
        ctx.close()
finally:
    shutil.rmtree(prof, ignore_errors=True)
print(f"{sum(res)}/{len(res)} passed")
sys.exit(0 if all(res) else 1)
