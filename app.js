// CTS Backtest Lab: artifact version. Prices, breadth and saved experiments live in Ake (OPFS + IndexedDB), or in plain IndexedDB where Ake cannot start.
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// No market data ships with the page (FMP terms forbid redistribution). A synthetic series shows how the page works;
// real prices come from each viewer's own FMP connector or a CSV.
const SAMPLE = "SAMPLE";
const STARTER = ["SPY", "QQQ", "IWM"];
const NAMES = { SPY: "S&P 500", QQQ: "Nasdaq 100", IWM: "Russell 2000", SAMPLE: "合成データ" };
const STRAT = {
  sma: "短期 SMA が長期 SMA より上の間だけ保有します。",
  rsi: "RSI が買いの値以下で買い、売りの値以上で売ります。",
  bh: "期間の最初の約定日に買い、最後まで持ちます。",
  b50: "50日線より上の銘柄の割合が、買いの値以上で買い、売りの値以下で売ります。",
  b200: "200日線より上の銘柄の割合が、買いの値以上で買い、売りの値以下で売ります。",
  b250: "50日と200日の両方が買いの値以上で買い、どちらかが売りの値以下で売ります。",
};
const STRAT_NAME = { sma: "移動平均クロス", rsi: "RSI 逆張り", bh: "買い持ち", b50: "Breadth 50日", b200: "Breadth 200日", b250: "Breadth 50+200日" };

const state = { divs: {}, store: null, idb: null, ake: "init", backend: "init", series: {}, meta: {}, breadth: null, exps: [], last: null, mcp: null, dl: null, sample: null, rules: [], mycards: [], draft: null, cursor: null };

// ---------- UI helpers ----------
function toast(msg) {
  const t = document.createElement("div"); t.className = "toast"; t.textContent = msg;
  const box = $("#toasts"); box.append(t); while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => t.remove(), 5000);
}
function setStatus(kind, text) { $("#st-dot").className = "dot " + (kind || ""); $("#st-text").textContent = text; }
const MINUS = "−";
const sgn = (x, s) => (x > 0 ? "+" : x < 0 ? MINUS : "") + s;
const sgnPct = (x, d = 1) => { if (x == null || !isFinite(x)) return "—"; const t = Math.abs(x * 100).toFixed(d); return sgn(+t ? x : 0, t + "%"); };
const sgnPt = (x, d = 1) => { if (x == null || !isFinite(x)) return "—"; const t = Math.abs(x * 100).toFixed(d); return sgn(+t ? x : 0, t + " pt"); };
const sgnUsd = (x) => (x == null || !isFinite(x) ? "—" : sgn(x, "$" + Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })));
const usd2 = (x) => "$" + x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtPct = (x, d = 1) => (x == null || !isFinite(x) ? "—" : (x < 0 ? "−" : "") + Math.abs(x * 100).toFixed(d) + "%");
const fmtUsd = (x) => (x == null || !isFinite(x) ? "—" : (x < 0 ? "−" : "") + "$" + Math.round(Math.abs(x)).toLocaleString("en-US"));
const fmtNum = (x, d = 2) => (x == null || !isFinite(x) ? "—" : (x < 0 ? "−" : "") + Math.abs(x).toFixed(d));
const cls = (x) => (x > 0.0005 ? "up" : x < -0.0005 ? "dn" : "mu");
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const addDays = (s, n) => { const d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const addYears = (s, n) => { const d = new Date(s + "T00:00:00Z"); d.setUTCFullYear(d.getUTCFullYear() + n); return d.toISOString().slice(0, 10); };

// ---------- Ake ----------
const PRICE_SCHEMA = { symbol: "string", date: "string", open: "float64", high: "float64", low: "float64", close: "float64", volume: "float64" };
const META_SCHEMA = { symbol: "string", basis: "string", source: "string", updated_ms: "float64" };
const BREADTH_SCHEMA = { series: "string", date: "string", b200: "float64?", b50: "float64?" };
const EXP_SCHEMA = { kind: "string", id: "string", saved_ms: "float64", json: "string" };
// Ake 2026.1.0-canary.7 deletes time-partitioned data 30 days after it was written, and retention cannot be turned off.
// Tables split only by a value (identity transform) never expire, so every table here is split by a value column.
const AKE_DIR = "cts-lab-v2", AKE_LEGACY_DIR = "cts-lab", AKE_MIGRATED = "cts-ake-v2-migrated";
const byValue = (column) => ({ partition: { column, transform: "identity" } });
const expKind = (id) => { const m = /^([a-z]+):/.exec(String(id)); return m ? m[1] : "exp"; };
const LEGACY_SCHEMA = { prices: PRICE_SCHEMA, symbols: META_SCHEMA, breadth: { date: "string", b200: "float64?", b50: "float64?" }, experiments: { id: "string", saved_ms: "float64", json: "string" } };

// each step gets a deadline so a stalled browser API cannot freeze the page
const within = (ms, pr, label) => Promise.race([pr, new Promise((_, ng) => setTimeout(() => ng(new Error(label + " が " + ms / 1000 + " 秒たっても終わりません")), ms))]);
// Visit marker: tells "the browser wiped this page's storage" apart from "the page opened at a different address".
const VISIT = (() => {
  const v = { origin: location.origin, first: null, count: 0, ok: false };
  try {
    const o = JSON.parse(localStorage.getItem("cts-visit") || "null");
    v.first = (o && o.first) || new Date().toISOString(); v.count = ((o && o.count) || 0) + 1;
    localStorage.setItem("cts-visit", JSON.stringify({ first: v.first, count: v.count }));
    v.ok = true;
  } catch (e) { v.err = String((e && e.message) || e); }
  return v;
})();
function visitFmt(iso) { const d = new Date(iso); const z = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`; }
function browserName() {
  const ua = navigator.userAgent;
  let m;
  if ((m = ua.match(/Edg\/(\d+)/))) return "Edge " + m[1];
  if ((m = ua.match(/(?:Chrome|CriOS)\/(\d+)/))) return "Chrome " + m[1];
  if ((m = ua.match(/Firefox\/(\d+)/))) return "Firefox " + m[1];
  const ios = ua.match(/OS (\d+)_(\d+)/), ver = ua.match(/Version\/(\d+(?:\.\d+)?)/);
  if (/iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "iOS / iPadOS の WebKit" + (ver ? "（Safari " + ver[1] + " 相当）" : ios ? "（iOS " + ios[1] + "." + ios[2] + "）" : "");
  if (ver && /Safari/.test(ua)) return "Safari " + ver[1];
  return "不明なブラウザ";
}
async function probe() {
  const d = state.diag = [];
  state.browser = browserName();
  const step = async (name, fn, ms = 5000) => { const t = performance.now(); try { const r = await within(ms, fn(), name); d.push({ name, ok: true, note: r || "", ms: Math.round(performance.now() - t) }); return true; } catch (e) { d.push({ name, ok: false, note: (e && e.message) || String(e) }); return false; } };
  await step("安全な接続", async () => { if (!isSecureContext) throw new Error("isSecureContext が false"); });
  await step("IndexedDB", () => new Promise((ok, ng) => { const r = indexedDB.open("cts-probe"); r.onsuccess = () => { r.result.close(); ok(); }; r.onerror = () => ng(r.error); r.onblocked = () => ng(new Error("blocked")); }));
  await step("OPFS", async () => { const dir = await navigator.storage.getDirectory(); const h = await dir.getFileHandle("cts-probe.txt", { create: true }); const w = await h.createWritable(); await w.write("ok"); await w.close(); });
  await step("Web Locks", () => navigator.locks.request("cts-probe-" + Math.random(), async () => {}));
  await step("SharedWorker", () => new Promise((ok, ng) => { const w = new SharedWorker(new URL("probe-worker.js", location.href).href, { name: "cts-probe" }); w.onerror = (e) => ng(new Error("起動エラー " + (e.message || ""))); w.port.onmessage = () => ok(); w.port.start(); w.port.postMessage("ping"); }));
  await step("保存の永続化の要求", () => navigator.storage.persist().then((x) => (x ? "許可" : "不許可")), 4000);
}
// Web Locks never answer inside a SharedWorker in some embedded WebKit views (the Claude iPad app). Ake needs them,
// so there it runs in a dedicated worker, one per tab.
async function akeWorkerMode() {
  const ios = /iOS/.test(browserName());
  try { if (localStorage.getItem("cts-akeworker") === "dedicated") { if (ios) return "dedicated"; localStorage.removeItem("cts-akeworker"); } } catch { }
  const ok = await new Promise((done) => {
    const t = setTimeout(() => done(false), 3000);
    try { const w = new SharedWorker(new URL("probe-locks-worker.js", location.href).href, { name: "cts-probe-lock" }); w.port.onmessage = (m) => { clearTimeout(t); done(m.data === "ok"); }; w.onerror = () => { clearTimeout(t); done(false); }; w.port.start(); w.port.postMessage("go"); }
    catch { clearTimeout(t); done(false); }
  });
  if (!ok && ios) try { localStorage.setItem("cts-akeworker", "dedicated"); } catch { }
  return ok ? "shared" : "dedicated";
}
// Dedicated Ake workers this page started. A failed or timed-out open must not leave one holding the store.
function killAkeWorkers() { for (const w of globalThis.__akeWorkers || []) try { w.terminate(); } catch { } globalThis.__akeWorkers = []; }
// Only one page can hold the store. A page that opens later asks the holder to let go; the holder stops saving.
const storeChannel = (() => { try { return new BroadcastChannel("cts-lab-store"); } catch { return null; } })();
if (storeChannel) storeChannel.onmessage = async (e) => {
  if (e.data !== "take" || state.backend !== "ake" || !state.store) return;
  const st = state.store; state.store = null; state.backend = "mem"; state.canRetry = true;
  state.loadErr = "別の画面でこのページが開かれたため、こちらでは保存を止めました。この画面で保存するには開き直してください";
  try { await within(3000, st.close(), "ストアを閉じる処理"); } catch { }
  killAkeWorkers();
  setStatus("ng", "保存なしで動作中"); renderLib(); renderAkeInfo();
  storeChannel.postMessage("released");
};
function askHolderToRelease() {
  if (!storeChannel) return Promise.resolve(false);
  return new Promise((done) => {
    const t = setTimeout(() => { storeChannel.removeEventListener("message", on); done(false); }, 5000);
    const on = (e) => { if (e.data === "released") { clearTimeout(t); storeChannel.removeEventListener("message", on); done(true); } };
    storeChannel.addEventListener("message", on);
    storeChannel.postMessage("take");
  });
}
async function openAke() {
  try {
    await probe();
    renderAkeInfo();
    if (state.diag.some((x) => !x.ok && x.name !== "保存の永続化の要求")) throw new Error("ブラウザの機能が足りません");
    setStatus("busy", "Ake を起動中");
    // Ake asks for persistent storage on open; in some embedded frames that request never answers
    try { const sm = navigator.storage, orig = sm.persist.bind(sm); Object.defineProperty(sm, "persist", { configurable: true, value: () => Promise.race([orig(), new Promise((ok) => setTimeout(() => ok(false), 3000))]) }); } catch (e) { console.warn(e); }
    globalThis.__akeWorkerMode = await akeWorkerMode();
    state.diag.push({ name: "SharedWorker 内の Web Locks", ok: true, note: globalThis.__akeWorkerMode === "dedicated" ? "応答なし。Ake を専用 Worker で動かします" : "OK" });
    renderAkeInfo();
    const { Store } = await within(10000, import("./ake/index-classic.js"), "Ake の読み込み");
    state.Store = Store;
    const store = await within(10000, Store.open({ directory: AKE_DIR }), "Ake のストアを開く処理");
    store.onStorageError = (e) => toast("保存に失敗しました：" + (e && e.name));
    state.store = store;
    state.t = await within(10000, (async () => ({
      prices: await store.openTable("prices", PRICE_SCHEMA, byValue("symbol")),
      meta: await store.openTable("symbols", META_SCHEMA, byValue("symbol")),
      breadth: await store.openTable("breadth", BREADTH_SCHEMA, byValue("series")),
      exps: await store.openTable("experiments", EXP_SCHEMA, byValue("kind")),
    }))(), "テーブルの登録");
    try { await migrateLegacyAke(store, state.t); state.migrateErr = null; }
    catch (e) { console.warn(e); state.migrateErr = (e && (e.name ? e.name + ": " : "") + e.message) || String(e); toast("以前の保存データを移せませんでした。次に開いたときにもう一度試します：" + state.migrateErr); }
    state.ake = "ok";
    return true;
  } catch (e) {
    console.warn(e);
    state.ake = "ng";
    state.akeErr = (e && e.message) || String(e);
    killAkeWorkers();
    return false;
  }
}
// One-time copy from the store written by Ake canary.6 (old file layout, which canary.7 cannot open).
// The old store is read with the old library in ake-legacy/ and left in place untouched.
// The proof that the copy finished is a marker row in the NEW store (experiments, id MIGRATION_MARK), written only
// after the copied rows were committed. localStorage only caches it. Any failure leaves the marker unwritten, so the
// next load tries again; the copy skips what is already there (symbol, experiment id, breadth), so a retry after a
// partial copy never writes a row twice.
const MIGRATION_MARK = "sys:ake-v2-migrated";
async function legacyAkeExists() {
  const root = await navigator.storage.getDirectory();
  try { await root.getDirectoryHandle(AKE_LEGACY_DIR); return true; } catch (e) { if (e && e.name === "NotFoundError") return false; throw e; }
}
// Two tabs opening the new store for the first time must not both copy: the whole check, copy and marker commit run
// under one origin-wide Web Lock, and the marker and destination are read again inside it.
const MIGRATION_LOCK = "cts-ake-v2-migration";
async function migrateLegacyAke(store, t) {
  if (localStorage.getItem(AKE_MIGRATED)) return;
  if (!navigator.locks) throw new Error("Web Locks が使えません");
  await navigator.locks.request(MIGRATION_LOCK, { signal: AbortSignal.timeout(120000) }, () => migrateLegacyAkeLocked(store, t));
}
async function migrateLegacyAkeLocked(store, t) {
  if (localStorage.getItem(AKE_MIGRATED)) return;
  const cache = (n) => { try { localStorage.setItem(AKE_MIGRATED, n); } catch { } };
  const mark = async (note) => { t.exps.append({ kind: "sys", id: MIGRATION_MARK, saved_ms: Date.now(), json: JSON.stringify({ note }) }); await store.commit(); cache(note); };
  const cur = { symbols: await store.read("symbols"), experiments: await store.read("experiments"), breadth: await store.read("breadth") };
  const m = cur.experiments.find((r) => r.id === MIGRATION_MARK);
  if (m) { cache(m.json); return; }
  if (!(await legacyAkeExists())) return mark("none");
  setStatus("busy", "以前の保存データを移しています");
  const before = (globalThis.__akeWorkers || []).length;
  let old, data;
  try {
    const { Store: Old } = await within(10000, import("./ake-legacy/index-classic.js"), "以前の Ake の読み込み");
    old = await within(20000, Old.open({ directory: AKE_LEGACY_DIR }), "以前のストアを開く処理");
    for (const [n, sc] of Object.entries(LEGACY_SCHEMA)) await old.table(n, sc);
    data = {}; for (const n of Object.keys(LEGACY_SCHEMA)) data[n] = await old.read(n);
  } finally {
    if (old) try { await within(5000, old.close(), "以前のストアを閉じる処理"); } catch (e) { console.warn(e); }
    for (const w of (globalThis.__akeWorkers || []).splice(before)) try { w.terminate(); } catch { }
  }
  const haveSym = new Set(cur.symbols.map((r) => r.symbol)), haveId = new Set(cur.experiments.map((r) => r.id));
  const by = {};
  for (const r of data.prices) (by[r.symbol] ||= []).push(r);
  const syms = Object.keys(by).filter((x) => !haveSym.has(x));
  for (const sym of syms) t.prices.appendBatch({ ...colsOf(sym, by[sym]), symbol: by[sym].map(() => sym) });
  for (const r of data.symbols) if (!haveSym.has(r.symbol)) t.meta.append(r);
  if (data.breadth.length && !cur.breadth.length) t.breadth.appendBatch({ series: data.breadth.map(() => "breadth"), date: data.breadth.map((r) => r.date), b200: data.breadth.map((r) => r.b200), b50: data.breadth.map((r) => r.b50) });
  const exps = data.experiments.filter((r) => !haveId.has(r.id));
  for (const r of exps) t.exps.append({ kind: expKind(r.id), id: r.id, saved_ms: r.saved_ms, json: r.json });
  await store.commit();
  await mark(`${syms.length} symbols, ${exps.length} records`);
  toast(`以前の保存データ（${syms.length} 銘柄、実験など ${exps.length} 件）を新しい保存形式に移しました`);
}
// Move a browser that saves in IndexedDB over to Ake. The IndexedDB copy is left in place as a backup.
async function moveToAke() {
  const btn = $("#to-ake"); btn.disabled = true; btn.setAttribute("aria-busy", "true");
  try {
    setStatus("busy", "Ake を起動中");
    if (!(await within(25000, openAke(), "Ake の起動").catch(() => false))) { toast("Ake を起動できませんでした：" + (state.akeErr || "")); setStatus("ok", "このブラウザに保存中（IndexedDB）"); return; }
    state.backend = "ake";
    for (const [sym, d] of Object.entries(state.series)) {
      setStatus("busy", `${sym} を保存中`);
      const rows = Array.from({ length: d.date.length }, (_, i) => ({ date: d.date[i], open: d.open[i], high: d.high[i], low: d.low[i], close: d.close[i], volume: d.volume[i] }));
      const m = state.meta[sym] || {};
      await DB.savePrices(sym, rows, { basis: m.basis || "unk", source: m.source || "" }, true); state.meta[sym] = { ...m, saved: true };
    }
    if (state.breadth) await DB.saveBreadth(state.breadth.dates.map((d) => ({ date: d, ...state.breadth.map.get(d) })));
    if (state.exps.length) await DB.putExps(state.exps);
    setPref("ake"); state.ake = "ok";
    setStatus("ok", "このブラウザに保存中（Ake）"); toast("Ake に移しました。IndexedDB の分は控えとして残しています");
    renderLib(); renderAkeInfo();
  } catch (e) { console.error(e); toast("Ake に移せませんでした：" + e.message); state.backend = "idb"; setStatus("ok", "このブラウザに保存中（IndexedDB）"); }
  finally { btn.disabled = false; btn.removeAttribute("aria-busy"); $("#to-ake").hidden = state.backend !== "idb"; }
}
// Storage diagnosis: repeats each step Ake takes, in a separate store, and times it. Does not change where data is saved.
async function diagAke() {
  const rows = [], btn = $("#ake-diag"), box = $("#ake-diag-out");
  btn.disabled = true; btn.setAttribute("aria-busy", "true");
  const show = (busy) => { box.innerHTML = `<div class="scroll"><table><thead><tr><th scope="col">確認した手順</th><th scope="col" class="tl">結果</th><th scope="col" class="tl">詳細</th></tr></thead><tbody>${rows.map((x) => `<tr><td>${esc(x.name)}</td><td class="tl">${x.ok ? `<span class="badge ok">OK</span>` : `<span class="badge ng">失敗</span>`}</td><td class="tl mu">${esc([x.note, x.ms != null ? x.ms + " ms" : ""].filter(Boolean).join(" · "))}</td></tr>`).join("")}${busy ? `<tr><td colspan="3" class="mu">${esc(busy)}</td></tr>` : ""}</tbody></table></div>`; };
  const step = async (name, fn, ms = 10000) => {
    show(name + " を確認中…"); const t = performance.now();
    try { const note = await within(ms, fn(), name); rows.push({ name, ok: true, note: note || "", ms: Math.round(performance.now() - t) }); return true; }
    catch (e) { rows.push({ name, ok: false, note: (e && e.message) || String(e), ms: Math.round(performance.now() - t) }); return false; }
  };
  let store = null;
  try {
    rows.push({ name: "ブラウザ", ok: true, note: browserName() + " · " + navigator.userAgent.slice(0, 120) });
    await step("Promise.withResolvers", async () => { if (typeof Promise.withResolvers !== "function") throw new Error("ありません"); });
    await step("crypto.randomUUID", async () => { crypto.randomUUID(); });
    // each worker kind runs the same checks and reports them one by one, so a hang names its check
    const probeWorker = (label, make, ms) => new Promise((done) => {
      show(label + " を確認中…"); const t0 = performance.now(); let started = false, current = "";
      const finish = (ok, note) => { clearTimeout(timer); rows.splice(at, 0, { name: label, ok, note, ms: Math.round(performance.now() - t0) }); done(ok); };
      const at = rows.length;
      const timer = setTimeout(() => finish(false, started ? `起動しましたが「${current}」で止まりました` : "起動しませんでした"), ms);
      const onmsg = (m) => {
        const d = m.data;
        if (d.type === "hello") started = true;
        else if (d.type === "start") { current = d.name; show(label + "：" + d.name + " を確認中…"); }
        else if (d.type === "row") rows.push({ ...d.row, name: "　" + d.row.name });
        else if (d.type === "done") finish(rows.slice(at).every((x) => x.ok), "");
      };
      try { const w = make(); if (w.port) { w.port.onmessage = onmsg; w.onerror = (e) => finish(false, "起動エラー " + (e.message || "")); w.port.start(); w.port.postMessage("go"); } else { w.onmessage = onmsg; w.onerror = (e) => finish(false, "起動エラー " + (e.message || "")); w.postMessage("go"); } }
      catch (e) { finish(false, e.message); }
    });
    const url = new URL("probe-module-worker.js", location.href).href;
    await probeWorker("専用 Worker", () => new Worker(url), 45000);
    await probeWorker("クラシック型 SharedWorker", () => new SharedWorker(url, { name: "cts-probe-c2" }), 45000);
    await probeWorker("モジュール型 SharedWorker", () => new SharedWorker(url, { type: "module", name: "cts-probe-m2" }), 45000);
    globalThis.__akeWorkerMode = await akeWorkerMode(); rows.push({ name: "Ake の Worker", ok: true, note: globalThis.__akeWorkerMode === "dedicated" ? "専用 Worker" : "SharedWorker" });
    let Store;
    if (!(await step("Ake の読み込み", async () => { ({ Store } = await import("./ake/index-classic.js")); }))) return;
    if (!(await step("ストアを開く", async () => { store = await Store.open({ directory: "cts-lab-diag2" }); }, 20000))) return;
    let t;
    if (!(await step("テーブルの登録", async () => { t = await store.openTable("probe", { k: "string", d: "string", v: "float64" }, byValue("k")); }))) return;
    await step("書き込みと確定", async () => { t.append({ k: "probe", d: new Date().toISOString(), v: 1 }); await store.commit(); });
    await step("読み出し", async () => { const r = await store.read("probe"); return r.length + " 行"; });
  } finally {
    if (store) try { await within(5000, store.close(), "閉じる処理"); } catch { }
    btn.disabled = false; btn.removeAttribute("aria-busy"); show("");
  }
}
function toSeries(rows) {
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const n = rows.length, s = { date: new Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  rows.forEach((r, i) => { s.date[i] = r.date; s.open[i] = r.open; s.high[i] = r.high; s.low[i] = r.low; s.close[i] = r.close; s.volume[i] = r.volume || 0; });
  return s;
}
function jsonToRows(j) { return j.date.map((d, i) => ({ date: d, open: j.open[i], high: j.high[i], low: j.low[i], close: j.close[i], volume: j.volume ? j.volume[i] : 0 })); }

// ---------- storage: Ake first, IndexedDB as the fallback, memory as the last resort ----------
const saving = () => state.backend === "ake" || state.backend === "idb";
const BACKEND_NAME = { ake: "Ake", idb: "IndexedDB", mem: "保存なし", init: "確認中" };
const idbReq = (r) => new Promise((ok, ng) => { r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error); });
const idbTx = (stores, mode, fn) => new Promise((ok, ng) => {
  const tx = state.idb.transaction(stores, mode); let out;
  tx.oncomplete = () => ok(out); tx.onerror = () => ng(tx.error); tx.onabort = () => ng(tx.error || new Error("中断されました"));
  Promise.resolve(fn(tx)).then((v) => (out = v), (e) => { try { tx.abort(); } catch { } ng(e); });
});
async function openIdb() {
  try {
    state.idb = await within(8000, new Promise((ok, ng) => {
      const r = indexedDB.open("cts-lab-idb", 1);
      r.onupgradeneeded = () => { const db = r.result; for (const [n, k] of [["prices", "symbol"], ["meta", "symbol"], ["breadth", "key"], ["exps", "id"]]) if (!db.objectStoreNames.contains(n)) db.createObjectStore(n, { keyPath: k }); };
      r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error); r.onblocked = () => ng(new Error("ほかのタブが使用中です"));
    }), "IndexedDB を開く処理");
    try { await within(3000, navigator.storage.persist(), "永続化"); } catch { }
    return true;
  } catch (e) { console.error(e); state.idbErr = (e && e.message) || String(e); return false; }
}
const colsOf = (sym, rows) => ({ symbol: sym, date: rows.map((r) => r.date), open: rows.map((r) => r.open), high: rows.map((r) => r.high), low: rows.map((r) => r.low), close: rows.map((r) => r.close), volume: rows.map((r) => r.volume || 0) });
const DB = {
  async readAll() {
    if (state.backend === "ake") {
      const [rows, metas, br, ex] = await Promise.all([state.store.read("prices"), state.store.read("symbols"), state.store.read("breadth"), state.store.read("experiments")]);
      const by = {};
      for (const r of rows) (by[r.symbol] ||= []).push(r);
      return { by, metas, br, ex };
    }
    return idbTx(["prices", "meta", "breadth", "exps"], "readonly", async (tx) => {
      const [p, metas, b, ex] = await Promise.all(["prices", "meta", "breadth", "exps"].map((n) => idbReq(tx.objectStore(n).getAll())));
      const by = {};
      for (const c of p) by[c.symbol] = jsonToRows(c);
      return { by, metas, br: (b[0] && b[0].rows) || [], ex };
    });
  },
  async savePrices(sym, rows, meta, replace) {
    if (state.backend === "ake") {
      if (replace) await state.store.deleteWhere("prices", (r) => r.symbol === sym);
      const n = rows.length;
      state.t.prices.appendBatch({
        symbol: new Array(n).fill(sym), date: rows.map((r) => r.date),
        open: Float64Array.from(rows, (r) => r.open), high: Float64Array.from(rows, (r) => r.high), low: Float64Array.from(rows, (r) => r.low),
        close: Float64Array.from(rows, (r) => r.close), volume: Float64Array.from(rows, (r) => r.volume || 0),
      });
      await state.store.deleteWhere("symbols", (r) => r.symbol === sym);
      state.t.meta.append({ symbol: sym, basis: meta.basis, source: meta.source, updated_ms: Date.now() });
      await state.store.commit();
      return true;
    }
    if (state.backend === "idb") {
      const s = state.series[sym];
      const full = replace || !s ? rows : Array.from({ length: s.date.length }, (_, i) => ({ date: s.date[i], open: s.open[i], high: s.high[i], low: s.low[i], close: s.close[i], volume: s.volume[i] }));
      await idbTx(["prices", "meta"], "readwrite", (tx) => { tx.objectStore("prices").put(colsOf(sym, full)); tx.objectStore("meta").put({ symbol: sym, basis: meta.basis, source: meta.source, updated_ms: Date.now() }); });
      return true;
    }
    return false;
  },
  async appendPrices(sym, rows, meta) {
    if (state.backend === "ake") {
      const n = rows.length;
      state.t.prices.appendBatch({ symbol: new Array(n).fill(sym), date: rows.map((x) => x.date), open: Float64Array.from(rows, (x) => x.open), high: Float64Array.from(rows, (x) => x.high), low: Float64Array.from(rows, (x) => x.low), close: Float64Array.from(rows, (x) => x.close), volume: Float64Array.from(rows, (x) => x.volume) });
      await state.store.deleteWhere("symbols", (x) => x.symbol === sym);
      state.t.meta.append({ symbol: sym, basis: meta.basis, source: meta.source, updated_ms: Date.now() });
      await state.store.commit();
      return true;
    }
    return DB.savePrices(sym, [], meta, false); // IndexedDB keeps one record per symbol: rewrite it from the merged series
  },
  async deleteSymbol(sym) {
    if (state.backend === "ake") { await state.store.deleteWhere("prices", (r) => r.symbol === sym); await state.store.deleteWhere("symbols", (r) => r.symbol === sym); await state.store.commit(); }
    else if (state.backend === "idb") await idbTx(["prices", "meta"], "readwrite", (tx) => { tx.objectStore("prices").delete(sym); tx.objectStore("meta").delete(sym); });
  },
  async saveBreadth(out) {
    if (state.backend === "ake") {
      await state.store.deleteWhere("breadth", () => true);
      state.t.breadth.appendBatch({ series: out.map(() => "breadth"), date: out.map((r) => r.date), b200: out.map((r) => r.b200), b50: out.map((r) => r.b50) });
      await state.store.commit();
    } else if (state.backend === "idb") await idbTx(["breadth"], "readwrite", (tx) => { tx.objectStore("breadth").put({ key: "all", rows: out }); });
  },
  async putExps(list) {
    const recs = list.map((e) => { const { id, saved, ...rest } = e; return { id, saved_ms: +saved || Date.now(), json: JSON.stringify(rest) }; });
    if (state.backend === "ake") { for (const r of recs) state.t.exps.append({ kind: expKind(r.id), ...r }); await state.store.commit(); }
    else if (state.backend === "idb") await idbTx(["exps"], "readwrite", (tx) => { for (const r of recs) tx.objectStore("exps").put(r); });
  },
  async deleteExp(id) {
    if (state.backend === "ake") { await state.store.deleteWhere("experiments", (r) => r.id === id); await state.store.commit(); }
    else if (state.backend === "idb") await idbTx(["exps"], "readwrite", (tx) => { tx.objectStore("exps").delete(id); });
  },
};
// Ake refuses a delete while another call holds a snapshot, so storage calls run one at a time.
let dbChain = Promise.resolve();
const serial = (fn) => { const r = dbChain.then(fn, fn); dbChain = r.catch(() => {}); return r; };
for (const k of Object.keys(DB)) { const f = DB[k]; DB[k] = (...a) => serial(() => f.apply(DB, a)); }
async function savePrices(sym, rows, meta, replace) { return saving() ? DB.savePrices(sym, rows, meta, replace) : false; }
// Bundled prices load first so the page is usable at once; storage opens alongside and takes over when it is ready.
function loadSample() {
  // Seeded random walk with calm uptrends and a few sharp drawdowns, so every strategy has something to react to.
  let x = 20260101; const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  const gauss = () => { const u = Math.max(rnd(), 1e-9), v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const rows = [], d = new Date(Date.UTC(2004, 0, 2)), end = todayStr();
  let c = 100, regime = 0, left = 0;
  while (true) {
    const ds = d.toISOString().slice(0, 10); if (ds > end) break;
    const wd = d.getUTCDay();
    if (wd > 0 && wd < 6) {
      if (left-- <= 0) { regime = rnd() < 0.3 ? 1 : 0; left = regime ? 60 + Math.floor(rnd() * 180) : 250 + Math.floor(rnd() * 500); }
      const mu = regime ? -0.003 : 0.0004, sd = regime ? 0.024 : 0.010;
      const o = c * (1 + gauss() * sd * 0.3), cl = o * (1 + mu + gauss() * sd);
      const hi = Math.max(o, cl) * (1 + Math.abs(gauss()) * sd * 0.4), lo = Math.min(o, cl) * (1 - Math.abs(gauss()) * sd * 0.4);
      rows.push({ date: ds, open: +o.toFixed(2), high: +hi.toFixed(2), low: +lo.toFixed(2), close: +cl.toFixed(2), volume: 0 });
      c = cl;
    }
    d.setUTCDate(d.getUTCDate() + 1);
  }
  state.series[SAMPLE] = toSeries(rows);
  state.meta[SAMPLE] = { basis: "sample", source: "合成データ（このページが乱数で作成）", updated: Date.now(), saved: false, sample: true };
}
// Pick storage by what the browser can do, not by device name. A browser that already keeps data in one store
// stays with it, so saved data never disappears from view after a switch.
const PREF_KEY = "cts-backend";
const getPref = () => { try { return localStorage.getItem(PREF_KEY); } catch { return null; } };
const setPref = (v) => { try { localStorage.setItem(PREF_KEY, v); } catch { } };
async function idbHasData() {
  try {
    if (indexedDB.databases) { const list = await within(3000, indexedDB.databases(), "IndexedDB の一覧"); if (!list.some((d) => d.name === "cts-lab-idb")) return false; }
    if (!(await openIdb())) return false;
    const n = await idbTx(["prices"], "readonly", (tx) => idbReq(tx.objectStore("prices").count()));
    if (!n) { state.idb.close(); state.idb = null; }
    return n > 0;
  } catch { return false; }
}
async function openStorage() {
  let pref = getPref();
  if (!pref && (await idbHasData())) pref = "idb";
  if (pref === "idb") { state.akeErr = "このブラウザは以前から IndexedDB に保存しています"; state.ake = "skip"; if (state.idb || (await openIdb())) { setPref("idb"); return "idb"; } return "mem"; }
  const tryAke = () => within(25000, openAke(), "Ake の起動").catch((e) => { state.ake = "ng"; state.akeErr = e.message; killAkeWorkers(); return false; });
  let ok = await tryAke();
  if (!ok && /already open/.test(state.akeErr || "")) { setStatus("busy", "ほかの画面に保存先を譲ってもらっています"); await askHolderToRelease(); }
  // A page that just closed (an older version of this artifact, or a reload) can still hold the store for a moment.
  if (!ok && (pref === "ake" || /already open/.test(state.akeErr || ""))) { state.akeErr1 = state.akeErr; setStatus("busy", "Ake をもう一度開いています"); await new Promise((r) => setTimeout(r, 4000)); ok = await tryAke(); }
  if (ok) { setPref("ake"); return "ake"; }
  if (pref === "ake") { state.loadErr = `Ake に保存したデータを開けませんでした。理由：${state.akeErr || "不明"}。データを守るため、保存先は切り替えていません`; state.canRetry = true; return "mem"; }
  setStatus("busy", "IndexedDB を準備中");
  if (await openIdb()) { setPref("idb"); return "idb"; }
  return "mem";
}
async function loadAll() {
  setStatus("busy", "保存先を確認中");
  const opening = openStorage();
  loadSample();
  renderSymbols(); renderLib(); updateBreadthUI();
  const first = run(readParams(), true); if (first) showResult(first);
  state.backend = await opening;
  if (saving()) {
    setStatus("busy", "保存データを読み込み中");
    try {
      const { by, metas, br, ex } = await within(30000, DB.readAll(), "保存データの読み込み");
      for (const [s, rs] of Object.entries(by)) if (rs.length) { state.series[s] = toSeries(rs); if (s.startsWith("PF:")) NAMES[s] = "ポートフォリオ"; }
      for (const m of metas) if (by[m.symbol]) state.meta[m.symbol] = { basis: m.basis, source: m.source, updated: m.updated_ms, saved: true };
      if (br.length) state.breadth = toBreadth(br);
      const have = new Set(state.exps.map((e) => e.id));
      const haveR = new Set(state.rules.map((x) => x.id));
      for (const r of ex) { try { if (String(r.id).startsWith("sys:")) continue; if (String(r.id).startsWith("div:")) { const o = JSON.parse(r.json); if (o && o.sym && Array.isArray(o.divs)) state.divs[o.sym] = { divs: o.divs, saved: r.saved_ms }; } else if (String(r.id).startsWith("card:")) { const o = { id: r.id, saved: r.saved_ms, ...JSON.parse(r.json) }; if (!state.mycards.some((x) => x.id === o.id) && !RULES.check(o.rule).length) state.mycards.push(o); } else if (String(r.id).startsWith("rule:")) { if (!haveR.has(r.id)) { haveR.add(r.id); const o = { id: r.id, saved: r.saved_ms, ...JSON.parse(r.json) }; if (!RULES.check(o.rule).length) state.rules.push(o); } } else if (!have.has(r.id)) state.exps.push({ id: r.id, saved: r.saved_ms, ...JSON.parse(r.json) }); } catch { } }
      state.rules.sort((a, b) => b.saved - a.saved); renderStratOptions();
      state.exps.sort((a, b) => b.saved - a.saved);
    } catch (e) { console.error(e); state.loadErr = e.message; state.backend = "mem"; }
  }
  if (state.backend === "ake") setStatus("ok", "このブラウザに保存中（Ake）");
  else if (state.backend === "idb") setStatus("ok", "このブラウザに保存中（IndexedDB）");
  else { setStatus("ng", "保存なしで動作中"); if (state.canRetry) toast("Ake を開けませんでした。理由は株価ライブラリの「このブラウザの保存先」に出ています"); }
  renderSymbols(); renderLib(); renderExps(); renderAkeInfo(); updateBreadthUI();
  if (state.last) { const r = run(state.last.p, true); if (r) showResult(r); }
}
// ---------- breadth ----------
function toBreadth(rows) {
  rows.sort((a, b) => (a.date < b.date ? -1 : 1));
  const m = new Map();
  for (const r of rows) m.set(r.date, { b200: r.b200, b50: r.b50 });
  return { map: m, dates: rows.map((r) => r.date), first: rows[0].date, last: rows[rows.length - 1].date };
}
function parseCsv(text) {
  const lines = text.replace(/\r/g, "").split("\n").filter((l) => l.trim());
  const head = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
  return { head, rows: lines.slice(1).map((l) => l.split(",")) };
}
async function importBreadth(file) { return importBreadthText(await file.text()); }
async function importBreadthText(text) {
  const { head, rows } = parseCsv(text);
  const lc = head.map((h) => h.toLowerCase());
  const di = lc.indexOf("date"), i200 = head.indexOf("Breadth_Index_Raw"), i50 = head.indexOf("Breadth_50_Index_Raw");
  if (di < 0 || (i200 < 0 && i50 < 0)) throw new Error("Date と Breadth_Index_Raw（または Breadth_50_Index_Raw）の列が見つかりません");
  const num = (v) => { const x = parseFloat(v); return isFinite(x) ? x : null; };
  let out = rows.map((c) => ({ date: (c[di] || "").slice(0, 10), b200: i200 >= 0 ? num(c[i200]) : null, b50: i50 >= 0 ? num(c[i50]) : null })).filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date));
  const mx = Math.max(...out.map((r) => Math.max(r.b200 ?? 0, r.b50 ?? 0)));
  if (mx <= 1.5) out = out.map((r) => ({ date: r.date, b200: r.b200 == null ? null : r.b200 * 100, b50: r.b50 == null ? null : r.b50 * 100 }));
  if (!out.length) throw new Error("データ行がありません");
  state.breadth = toBreadth(out.slice());
  await DB.saveBreadth(out);
  updateBreadthUI(); renderAkeInfo();
  return out.length;
}
// data/breadth.csv is a copy of the public Market Breadth CSV (tradermonty.github.io/market-breadth-analysis),
// trimmed to Date and the two raw columns and replaced once a day.
async function fetchBreadth() {
  const btns = $$("[data-br-fetch]");
  btns.forEach((b) => (b.disabled = true));
  const log = $("#br-status");
  try {
    log.textContent = "ブレドスを読み込んでいます…";
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 20000);
    let res;
    try { res = await fetch("data/breadth.csv?t=" + Date.now(), { cache: "no-store", signal: ctl.signal }); } finally { clearTimeout(t); }
    if (!res.ok) throw new Error("HTTP " + res.status);
    const n = await importBreadthText(await res.text());
    toast(`ブレドスを ${n.toLocaleString()} 日分取り込みました`);
    $("#run-msg").textContent = "";
    const v = $("#strat").value; if (v.startsWith("custom:")) rerun();
  } catch (e) {
    updateBreadthUI();
    log.textContent = e && e.name === "AbortError" ? "読み込みに時間がかかりすぎました。もう一度押してください。" : "ブレドスを読み込めませんでした：" + ((e && e.message) || e);
  } finally { btns.forEach((b) => (b.disabled = false)); updateStratUI(); if ($("#v-pf") && !$("#v-pf").hidden) renderPf(); }
}
function updateBreadthUI() {
  const b = state.breadth;
  $("#br-status").textContent = b ? `${b.dates.length.toLocaleString()} 日分（${b.first} 〜 ${b.last}）を取り込み済みです。${saving() ? "このブラウザに保存しています。" : "保存できないため、このタブを閉じると消えます。"}` :
    "まだ取り込んでいません。「最新のブレドスを取り込む」を押すと、Market Breadth Analysis の公開データ（毎日更新）が入ります。";
  $("#br-badge").innerHTML = b ? `<span class="badge ok">取り込み済み</span>` : `<span class="badge">未取り込み</span>`;
  for (const v of ["b50", "b200", "b250"]) { const o = $(`#strat option[value=${v}]`); if (o) o.textContent = STRAT_NAME[v].replace("Breadth", "Market Breadth") + (b ? "" : "（CSV が必要）"); }
  updateStratUI();
}
// ---------- indicators ----------
function sma(a, n) { const o = new Float64Array(a.length).fill(NaN); let s = 0; for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; if (i >= n - 1) o[i] = s / n; } return o; }
function rsi(c, n) {
  const o = new Float64Array(c.length).fill(NaN); let g = 0, l = 0;
  for (let i = 1; i < c.length; i++) {
    const d = c[i] - c[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= n) { g += up; l += dn; if (i === n) { g /= n; l /= n; o[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); } }
    else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; o[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); }
  }
  return o;
}

// signal[i]: desired position (1 long / 0 cash / null = no change) decided at close i
function signals(s, p) {
  const n = s.date.length, out = new Array(n).fill(null);
  if (p.strat === "sma") {
    const a = sma(s.close, p.smaS), b = sma(s.close, p.smaL);
    for (let i = 0; i < n; i++) if (isFinite(a[i]) && isFinite(b[i])) out[i] = a[i] > b[i] ? 1 : 0;
  } else if (p.strat === "rsi") {
    const r = rsi(s.close, p.rsiN);
    for (let i = 0; i < n; i++) if (isFinite(r[i])) out[i] = r[i] <= p.rsiB ? 1 : r[i] >= p.rsiX ? 0 : null;
  } else if (p.strat === "bh") {
    for (let i = 0; i < n; i++) out[i] = 1;
  } else if (p.strat.startsWith("custom:")) {
    return RULES.signals(s, p.rule, state.breadth, p.lag);
  } else {
    const B = state.breadth; let last = null;
    const di = B.dates; let k = 0;
    for (let i = 0; i < n; i++) {
      while (k < di.length && di[k] <= s.date[i]) { last = B.map.get(di[k]); k++; }
      if (!last) continue;
      const v50 = last.b50, v200 = last.b200;
      if (p.strat === "b50" && v50 != null) out[i] = v50 >= p.brB ? 1 : v50 <= p.brX ? 0 : null;
      if (p.strat === "b200" && v200 != null) out[i] = v200 >= p.brB ? 1 : v200 <= p.brX ? 0 : null;
      if (p.strat === "b250" && v50 != null && v200 != null) out[i] = v50 >= p.brB && v200 >= p.brB ? 1 : v50 <= p.brX || v200 <= p.brX ? 0 : null;
    }
  }
  return out;
}

// ---------- engine ----------
// divs: [[exDate, perShare], ...] or null. A position held at the previous close earns the dividend on the ex-date;
// it is reinvested at that day's close (no cost), or kept as cash if the position was sold at that day's open.
function backtest(s, p, sig, divs) {
  const i0 = s.date.findIndex((d) => d >= p.from);
  let i1 = -1; for (let i = s.date.length - 1; i >= 0; i--) if (s.date[i] <= p.to) { i1 = i; break; }
  if (i0 < 0 || i1 < i0 + 1) return null;
  const cost = p.cost / 10000, lag = p.lag;
  let cash = p.cap, sh = 0, pos = 0, entry = null;
  const eq = [], trades = [], pending = new Map(), log = [], dv = [];
  let dp = 0; if (divs) while (dp < divs.length && divs[dp][0] <= s.date[i0]) dp++;
  for (let i = i0; i <= i1; i++) {
    let got = 0;
    if (divs) while (dp < divs.length && divs[dp][0] <= s.date[i]) { if (sh > 0) { const c = sh * divs[dp][1]; got += c; dv.push({ d: s.date[i], ps: divs[dp][1], cash: c }); } dp++; }
    const want = pending.get(i); let paid = 0;
    if (want != null && want !== pos) {
      const px = s.open[i];
      if (want === 1) { const spend = cash / (1 + cost); paid = cash - spend; sh = spend / px; entry = { d: s.date[i], px, val: cash }; cash = 0; }
      else { const gross = sh * px; cash = gross * (1 - cost); paid = gross - cash; trades.push({ in: entry.d, out: s.date[i], pin: entry.px, pout: px, pnl: cash - entry.val, ret: cash / entry.val - 1, days: Math.round((Date.parse(s.date[i]) - Date.parse(entry.d)) / 864e5), open: false }); sh = 0; entry = null; }
      pos = want;
    }
    pending.delete(i);
    const v = sig[i];
    const tgt = p.strat === "bh" ? (i === i0 ? 1 : null) : v;
    if (tgt != null && i + lag <= i1) {
      // desired position at execution day = latest decision
      const prevWant = [...pending.values()].pop();
      const cur = prevWant != null ? prevWant : pos;
      if (tgt !== cur) pending.set(i + lag, tgt);
    }
    if (got) { if (pos === 1) sh += got / s.close[i]; else cash += got; }
    eq.push(cash + sh * s.close[i]);
    log.push({ sig: v, pos, sh, cash, cost: paid, div: got });
  }
  if (pos === 1 && entry) { const v = sh * s.close[i1]; trades.push({ in: entry.d, out: s.date[i1] + "（未決済）", pin: entry.px, pout: s.close[i1], pnl: v - entry.val, ret: v / entry.val - 1, days: Math.round((Date.parse(s.date[i1]) - Date.parse(entry.d)) / 864e5), open: true }); }
  const dates = s.date.slice(i0, i1 + 1);
  // Time in market: days that end holding shares (after that day's fills at the open), out of the days on which
  // a fill was possible (from the lag-th day on). Buy and hold is therefore 100%, open positions included.
  const f0 = Math.min(lag, dates.length - 1);
  let held = 0; for (let k = f0; k < log.length; k++) if (log[k].pos === 1) held++;
  return { dates, eq, trades, log, divs: dv, divOn: !!divs, exposure: held / Math.max(1, log.length - f0) };
}

function metrics(dates, eq, cap, trades, fromCap) {
  const n = eq.length, fin = eq[n - 1];
  const days = (Date.parse(dates[n - 1]) - Date.parse(dates[0])) / 864e5;
  const cagr = days > 0 ? Math.pow(fin / cap, 365.25 / days) - 1 : NaN;
  let peak = cap, mdd = 0; const dd = new Float64Array(n);
  for (let i = 0; i < n; i++) { peak = Math.max(peak, eq[i]); dd[i] = eq[i] / peak - 1; mdd = Math.min(mdd, dd[i]); }
  // fromCap: the portfolio buys on day one, so the change from the capital to day one's value (the buying cost,
  // 0% when there is none) always counts as the first daily return. The number of returns never depends on cost.
  const r = fromCap ? [eq[0] / cap - 1] : []; for (let i = 1; i < n; i++) r.push(eq[i] / eq[i - 1] - 1);
  const mu = r.reduce((a, b) => a + b, 0) / (r.length || 1);
  const sd = Math.sqrt(r.reduce((a, b) => a + (b - mu) ** 2, 0) / Math.max(1, r.length - 1));
  const closed = (trades || []).filter((t) => !t.open);
  const win = closed.length ? closed.filter((t) => t.pnl > 0).length / closed.length : NaN;
  return { fin, total: fin / cap - 1, cagr, mdd, dd, sharpe: sd > 0 ? (mu / sd) * Math.sqrt(252) : NaN, win, ntr: closed.length };
}

function periodRange(per, s) {
  const last = s.date[s.date.length - 1], first = s.date[0];
  if (per === "all") return [first, last];
  if (per === "2022" || per === "2020") return [per + "-01-01", per + "-12-31"];
  const y = parseInt(per); return [addYears(last, -y), last];
}

function readParams() {
  const v = (id) => parseFloat($(id).value);
  return {
    sym: getSym(), bench: $("#bench").value, strat: $("#strat").value,
    smaS: Math.round(v("#sma-s")), smaL: Math.round(v("#sma-l")), rsiN: Math.round(v("#rsi-n")), rsiB: v("#rsi-b"), rsiX: v("#rsi-x"),
    brB: v("#br-b"), brX: v("#br-x"), lag: parseInt($("#lag input:checked").value), per: $("#per input:checked")?.value || "custom",
    from: $("#d-from").value, to: $("#d-to").value, cap: v("#cap"), cost: v("#cost"), div: $("#div-on") ? $("#div-on").checked : true, bfill: $("#bfill") ? $("#bfill").value : "fixed",
    ...customOf($("#strat").value),
  };
}
function ruleById(id) { return id === "draft" ? state.draft : state.rules.find((x) => x.id === id) || null; }
function customOf(strat) {
  if (!strat.startsWith("custom:")) return {};
  const o = ruleById(strat.slice(7)); return o ? { rule: JSON.parse(JSON.stringify(o.rule)), ruleName: o.name } : {};
}
function validate(p) {
  if (!state.series[p.sym]) return "銘柄のデータがありません。";
  if (p.strat === "new") return "戦略ビルダーでルールを作ってください。";
  if (p.strat.startsWith("custom:")) { if (!p.rule || RULES.check(p.rule).length) return "ルールが見つかりません。"; if (RULES.usesBreadth(p.rule) && !state.breadth) return "このルールはブレドスを使います。上の「ブレドスを取り込む」を押してください。"; }
  if (!(p.cap >= 100)) return "初期資金は 100 ドル以上にしてください。";
  if (!(p.cost >= 0 && p.cost <= 500)) return "片道コストは 0〜500 bps にしてください。";
  if (!p.from || !p.to || p.from >= p.to) return "開始日は終了日より前にしてください。";
  if (p.strat === "sma" && !(p.smaS >= 2 && p.smaL > p.smaS && p.smaL <= 400)) return "SMA は 2 以上、短期 < 長期 ≤ 400 にしてください。";
  if (p.strat === "rsi" && !(p.rsiN >= 2 && p.rsiB < p.rsiX)) return "RSI は期間 2 以上、買いの値 < 売りの値にしてください。";
  if (p.strat.startsWith("b")&& p.strat !== "bh") { if (!state.breadth) return "ブレドスの CSV を株価ライブラリで取り込んでください。"; if (!(p.brX < p.brB)) return "売りの値は買いの値より小さくしてください。"; }
  return "";
}

function run(p, quiet) {
  const err = validate(p); if (err) { if (!quiet) $("#run-msg").textContent = err; return null; }
  const s = state.series[p.sym];
  const res = backtest(s, p, signals(s, p), divsFor(p, p.sym));
  if (!res) { if (!quiet) $("#run-msg").textContent = "この期間にはデータがありません。"; return null; }
  const q = { ...p, strat: "bh", lag: benchLag(p) };
  const bh = backtest(s, q, signals(s, q), divsFor(p, p.sym));
  return { p, res, m: metrics(res.dates, res.eq, p.cap, res.trades), bh, mb: metrics(bh.dates, bh.eq, p.cap, bh.trades), bn: benchmark(p, res.dates) };
}

// Buy and hold of the chosen comparison symbol over the same dates. Days it has no bar carry the last value;
// days before its history starts stay at the starting capital.
function benchmark(p, dates) {
  if (!p.bench || p.bench === p.sym || !state.series[p.bench]) return null;
  const s = state.series[p.bench], q = { ...p, strat: "bh", lag: benchLag(p) };
  const b = backtest(s, q, signals(s, q), divsFor(p, p.bench)); if (!b) return null;
  const at = new Map(b.dates.map((d, i) => [d, b.eq[i]]));
  let last = p.cap; const eq = dates.map((d) => (at.has(d) ? (last = at.get(d)) : last));
  return { sym: p.bench, eq, m: metrics(dates, eq, p.cap, []), from: b.dates[0] };
}
// Buy and hold is bought on the next trading day by default, so a slower fill for the strategy does not move the
// yardstick too. "matched" gives buy and hold the same delay as the strategy.
// Dividends for a symbol when the run includes them and the history is loaded; otherwise null (price only).
function divsFor(p, sym) { return p.div !== false && divState(sym) === "ok" ? state.divs[sym].divs : null; }
function benchLag(p) { return p.bfill === "matched" ? p.lag : 1; }
const BENCH_KEY = "cts-bench";
let wantBench = (() => { try { const v = localStorage.getItem(BENCH_KEY); return v == null ? "SPY" : v; } catch { return "SPY"; } })();
function setBench(v) { wantBench = v; const el = $("#bench"); if (el && [...el.options].some((o) => o.value === v)) el.value = v; }
function renderBench(syms) {
  const el = $("#bench"), opt = (v, t) => `<option value="${esc(v)}"${v === wantBench ? " selected" : ""}>${esc(t)}</option>`;
  el.innerHTML = opt("", "なし") + syms.map((s) => opt(s, s + (NAMES[s] ? `　${NAMES[s]}` : ""))).join("");
  if (![...el.options].some((o) => o.value === wantBench)) el.value = "";
}

// ---------- render results ----------
function title(p) {
  const d = { sma: `SMA ${p.smaS} / ${p.smaL}`, rsi: `RSI ${p.rsiN}（${p.rsiB} / ${p.rsiX}）`, bh: "買い持ち", b50: `Breadth 50日（${p.brB} / ${p.brX}%）`, b200: `Breadth 200日（${p.brB} / ${p.brX}%）`, b250: `Breadth 50+200日（${p.brB} / ${p.brX}%）` }[p.strat];
  return `${p.sym} · ${p.strat.startsWith("custom:") ? p.ruleName || "ルール" : d}`;
}
function showResult(r) {
  state.last = r; const { p, res, m, mb, bn } = r; $("#r-stale").hidden = true;
  $("#r-title").textContent = title(p);
  $("#r-sample").hidden = p.sym !== SAMPLE;
  $("#r-sub").textContent = `${res.dates[0]} 〜 ${res.dates[res.dates.length - 1]} · ${p.lag === 1 ? "翌営業日" : p.lag + "営業日後"}の始値で約定 · 片道 ${p.cost} bps · 初期資金 ${fmtUsd(p.cap)}` + (res.divOn ? " · 配当込み" : " · 配当なし") + (p.lag > 1 ? ` · 買い持ちは${benchLag(p) === 1 ? "翌営業日" : "同じ日"}に買う` : "");
  const k = (lab, val, c, d) => `<div class="kpi"><div class="l">${lab}</div><div class="v ${c}">${val}</div><div class="d">${d}</div></div>`;
  const vs0 = (a, b, f) => `買い持ち ${f(b)} · 差 <span class="${cls(a - b)}">${sgnPt(a - b)}</span>`;
  const vs = (a, b, f, key) => vs0(a, b, f) + (bn ? `<br>${esc(bn.sym)} ${f(bn.m[key])} · 差 <span class="${cls(a - bn.m[key])}">${sgnPt(a - bn.m[key])}</span>` : "");
  $("#kpis").innerHTML = [
    k("最終評価額", fmtUsd(m.fin), "", `買い持ち ${fmtUsd(mb.fin)}` + (bn ? `<br>${esc(bn.sym)} ${fmtUsd(bn.m.fin)}` : "")),
    shortPeriod(res.dates)
      ? k("期間のリターン", sgnPct(m.total), cls(m.total), vs(m.total, mb.total, sgnPct, "total") + `<br>CAGR ${sgnPct(m.cagr)}（1 年未満は年率にすると大きく振れます）`)
      : k("CAGR", sgnPct(m.cagr), cls(m.cagr), vs(m.cagr, mb.cagr, sgnPct, "cagr")),
    k("最大ドローダウン", fmtPct(m.mdd), m.mdd < 0 ? "dn" : "", vs(m.mdd, mb.mdd, fmtPct, "mdd")),
    k("シャープレシオ", fmtNum(m.sharpe), "", `買い持ち ${fmtNum(mb.sharpe)}` + (bn ? `<br>${esc(bn.sym)} ${fmtNum(bn.m.sharpe)}` : "")),
    k("勝率", fmtPct(m.win, 0), "", `決済 ${m.ntr} 回`),
    k("保有比率", fmtPct(res.exposure, 0), "", "期間のうち保有した日"),
  ].join("");
  $("#n-tr").textContent = res.trades.length;
  state.cursor = null;
  drawEq(); drawDd(); renderYears(); renderMonths(); renderTrades(); renderDivs(); renderChecks();
  if (!$("#rt-cmp").hidden) renderCompare();
  renderBuildKpis(); readReset();
  $("#save").disabled = false; $("#csv").disabled = !res.trades.length; $("#csv-day").disabled = false;
}
function shortPeriod(dates) { return (Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / 864e5 < 365; }
function kpiSkeleton() {
  $("#kpis").innerHTML = ["最終評価額", "CAGR", "最大ドローダウン", "シャープレシオ", "勝率", "保有比率"].map((l) => `<div class="kpi"><div class="l">${l}</div><div class="v"><span class="sk"></span></div><div class="d"><span class="sk" style="width:8em;height:.8em"></span></div></div>`).join("");
}
// How the run compares with buy and hold. Differences under 0.05 points count as the same, so buy and hold
// against itself never reads as a win.
function vsBhNotes(p, res, m, mb) {
  const tol = 0.0005, key = shortPeriod(res.dates) ? "total" : "cagr";
  const g = Math.abs(m[key] - mb[key]) < tol ? 0 : Math.sign(m[key] - mb[key]), d = Math.abs(m.mdd - mb.mdd) < tol ? 0 : Math.sign(m.mdd - mb.mdd);
  if (p.strat === "bh" && benchLag(p) === p.lag) return ["この戦略は買い持ちそのものなので、比べる買い持ちと同じ結果です。"];
  if (!res.trades.length) return ["この期間には売買がありませんでした。戦略が役に立つかどうかは、この結果からは判断できません。"];
  if (g === 0 && d === 0) return ["成長率も最大の下落も、買い持ちとほぼ同じです。"];
  if (g > 0 && d > 0) return ["成長率も下落の浅さも買い持ちを上回りました。期間を変えても同じになるか確かめてください。"];
  if (g > 0 && d < 0) return ["買い持ちより成長率は高く、下落も深くなっています。"];
  if (g > 0) return ["買い持ちより成長率は高く、最大の下落はほぼ同じです。"];
  if (g < 0 && d > 0) return ["成長率は買い持ちより低く、最大の下落は浅くなっています。何を優先するかで評価が分かれます。"];
  if (g < 0 && d < 0) return ["成長率も下落の浅さも、買い持ちを下回りました。"];
  if (g < 0) return ["買い持ちより成長率は低く、最大の下落はほぼ同じです。"];
  return d > 0 ? ["成長率は買い持ちとほぼ同じで、最大の下落は浅くなっています。"] : ["成長率は買い持ちとほぼ同じで、最大の下落は深くなっています。"];
}
function renderChecks() {
  const { p, res, m, mb } = state.last, items = [];
  if (m.ntr < 10) items.push(`決済した取引は ${m.ntr} 回です。回数が少ないので、勝率とシャープレシオはぶれやすい数字です。`);
  items.push(...vsBhNotes(p, res, m, mb));
  if (p.per === "all" || p.per === "20y") items.push("期間全体を使った結果なので、検証に使ったデータの中での成績（インサンプル）です。");
  const isBr = p.strat === "b50" || p.strat === "b200" || p.strat === "b250";
  if (isBr && state.breadth && state.breadth.first > res.dates[0]) items.push(`ブレドスのデータは ${state.breadth.first} からです。それより前は現金のままなので、期間を合わせると比べやすくなります。`);
  if (isBr) items.push("ブレドスは現在の構成銘柄から計算しているため、生存者バイアスと先読みバイアスがあります。");
  if (p.div !== false && divState(p.sym) === "adj") items.push(`${p.sym} は配当調整済みの価格なので、配当は値動きに含まれています。二重に足さないよう、配当は追加していません。`);
  if (p.div !== false && divState(p.sym) === "unknown") items.push(`${p.sym} は価格の基準が不明な CSV なので、配当は足していません。株価ライブラリで基準を「価格のみ」にして配当の履歴を取り込むと配当込みになります。`);
  if (p.div !== false && divState(p.sym) === "missing") items.push(`${p.sym} の配当の履歴を取り込めていないため、配当なしで計算しています。株価ライブラリで FMP から取り込み直すと配当込みになります。`);
  else if (res.divOn && res.divs.length) items.push(`配当・分配金を ${res.divs.length} 回受け取り、その日の終値で再投資しています（合計 ${fmtUsd(res.divs.reduce((a, x) => a + x.cash, 0))}、税金は含めていません）。`);
  if ((state.meta[p.sym] || {}).basis === "portfolio") items.push("この銘柄はポートフォリオの評価額です。始値・高値・安値も終値と同じ値なので、高値や安値を使うルールは本来の値動きを再現できません。約定もその日の評価額です。");
  if (shortPeriod(res.dates)) items.push("期間が 1 年未満なので、CAGR（年率）ではなく期間のリターンで比べています。");
  if (res.exposure < 0.5 && p.strat !== "bh") items.push(`株を持っていたのは期間の ${fmtPct(res.exposure, 0)} です。現金の金利は計算に入れていません。`);
  $("#checks").innerHTML = `<h2>結果を読むときの確認</h2><ul>${items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
  $("#checks").hidden = false;
}
// Line chart drawn at the element's width. The cursor follows the pointer or the arrow keys and fills the readout above.
function svgChart(svg, roEl, dates, series, opts) {
  const W = svg.clientWidth, H = svg.clientHeight || 340, L = 8, R = 64, T = 8, B = 24;
  const n = dates.length; if (!n || !W) { svg.innerHTML = ""; return; }
  const tf = opts.log ? (v) => Math.log(Math.max(v, 1e-9)) : (v) => v;
  let lo = Infinity, hi = -Infinity;
  for (const s of series) for (const v of s.v) { const t = tf(v); if (t < lo) lo = t; if (t > hi) hi = t; }
  if (opts.zeroTop) hi = 0;
  if (lo === hi) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.04; if (!opts.zeroTop) hi += pad; lo -= pad;
  const x = (i) => L + ((W - L - R) * i) / Math.max(1, n - 1), y = (v) => T + ((H - T - B) * (hi - tf(v))) / (hi - lo);
  let g = "";
  let ticks;
  if (opts.log) ticks = [0, 1, 2, 3, 4].map((k) => lo + ((hi - lo) * k) / 4);
  else { const span = hi - lo, mag = 10 ** Math.floor(Math.log10(span)), st = [1, 0.5, 0.25, 0.2, 0.1, 0.05].map((f) => f * mag).find((v) => span / v >= 4) || mag / 50; ticks = []; for (let k = Math.ceil(lo / st); k * st <= hi + 1e-9; k++) ticks.push(k === 0 ? 0 : k * st); }
  for (const tv of ticks) {
    const val = opts.log ? Math.exp(tv) : tv, yy = T + ((H - T - B) * (hi - tv)) / (hi - lo);
    g += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="var(--bd)"/><text x="${W - R + 8}" y="${yy + 4}" fill="var(--mut)" font-size="11">${esc(opts.fmt(val))}</text>`;
  }
  const yrs = []; let prevY = "";
  for (let i = 0; i < n; i++) { const yv = dates[i].slice(0, 4); if (yv !== prevY) { yrs.push(i); prevY = yv; } }
  const step = Math.ceil(yrs.length / Math.max(2, Math.floor((W - R) / 64)));
  yrs.forEach((i, j) => { if (j % step === 0 && x(i) > L + 14 && x(i) < W - R - 16) g += `<text x="${x(i)}" y="${H - 6}" fill="var(--mut)" font-size="11" text-anchor="middle">${dates[i].slice(0, 4)}</text>`; });
  const stride = Math.max(1, Math.floor(n / (W * 1.5)));
  for (const s of series) {
    let d = "";
    for (let i = 0; i < n; i += stride) d += (d ? "L" : "M") + x(i).toFixed(1) + " " + y(s.v[i]).toFixed(1);
    d += "L" + x(n - 1).toFixed(1) + " " + y(s.v[n - 1]).toFixed(1);
    if (s.fill) g += `<path d="${d}L${x(n - 1)} ${y(0)}L${x(0)} ${y(0)}Z" fill="${s.color}" fill-opacity=".12"/>`;
    g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.dash ? 1.25 : 1.5}" stroke-linejoin="round"${s.dash ? ' stroke-dasharray="5 3" stroke-opacity=".75"' : ""}/>`;
  }
  const last = series[series.length - 1], ly = y(last.v[n - 1]);
  g += `<rect x="${W - R + 2}" y="${ly - 9}" width="${R - 4}" height="18" rx="3" fill="${last.color}"/><text x="${W - R + 8}" y="${ly + 4}" font-size="11" font-weight="600" fill="var(--on)">${esc(opts.fmt(last.v[n - 1]))}</text>`;
  g += `<line class="cur" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="var(--fnt)" stroke-dasharray="2 3" visibility="hidden"/>`;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = g;
  const cur = svg.querySelector(".cur");
  const show = (i) => {
    if (i == null) { cur.setAttribute("visibility", "hidden"); i = n - 1; } else { cur.setAttribute("x1", x(i)); cur.setAttribute("x2", x(i)); cur.setAttribute("visibility", "visible"); }
    roEl.innerHTML = `<span>${dates[i]}</span>` + series.slice().reverse().map((s) => `<span>${s.name} <b style="color:${s.color === "var(--fnt)" ? "var(--ink)" : s.color}">${esc(opts.fmt(s.v[i]))}</b></span>`).join("") + (opts.extra ? opts.extra(i) : "");
  };
  show(state.cursor);
  svg.onpointermove = (e) => { const rc = svg.getBoundingClientRect(); const i = Math.round(((e.clientX - rc.left - L) / (W - L - R)) * (n - 1)); state.cursor = Math.max(0, Math.min(n - 1, i)); show(state.cursor); };
  svg.onpointerleave = () => { state.cursor = null; show(null); };
  svg.onkeydown = (e) => {
    const k = e.key; if (!["ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(k)) return; e.preventDefault();
    if (k === "Escape") { state.cursor = null; show(null); return; }
    const big = e.shiftKey ? 21 : 1; let i = state.cursor ?? n - 1;
    i = k === "ArrowLeft" ? i - big : k === "ArrowRight" ? i + big : k === "Home" ? 0 : n - 1;
    state.cursor = Math.max(0, Math.min(n - 1, i)); show(state.cursor);
  };
}
function benchKeys(bn) { $$(".key-bn").forEach((k) => { k.hidden = !bn; if (bn) k.querySelector(".bn-name").textContent = bn.sym + " の買い持ち"; }); }
function drawEq() {
  if (!state.last || $("#rt-eq").hidden) return; const { res, bh, bn } = state.last;
  benchKeys(bn);
  svgChart($("#svg-eq"), $("#ro-eq"), res.dates, [...(bn ? [{ name: bn.sym + " の買い持ち", v: bn.eq, color: "var(--ink)", dash: true }] : []), { name: "買い持ち", v: bh.eq, color: "var(--fnt)" }, { name: "戦略", v: res.eq, color: "var(--pr)" }],
    { log: $("#logy").checked, fmt: (v) => (v === 0 ? "$0" : v >= 1e6 ? "$" + (v / 1e6).toFixed(2) + "M" : "$" + (v / 1000).toFixed(v < 1e4 ? 1 : 0) + "k") });
}
function drawDd() {
  if (!state.last || $("#rt-dd").hidden) return; const { res, m, mb, bn } = state.last;
  benchKeys(bn);
  svgChart($("#svg-dd"), $("#ro-dd"), res.dates, [...(bn ? [{ name: bn.sym + " の買い持ち", v: bn.m.dd, color: "var(--ink)", dash: true }] : []), { name: "買い持ち", v: mb.dd, color: "var(--fnt)" }, { name: "戦略", v: m.dd, color: "var(--pr)", fill: true }], { zeroTop: true, fmt: (v) => fmtPct(v, 1) });
}
function periodReturns(dates, eq, cap, key) {
  const out = new Map(); let prevEnd = cap;
  for (let i = 0; i < dates.length; i++) {
    const k = key(dates[i]); const o = out.get(k) || { start: prevEnd, end: 0 }; o.end = eq[i]; out.set(k, o);
    if (i + 1 === dates.length || key(dates[i + 1]) !== k) prevEnd = eq[i];
  }
  return [...out].map(([k, o]) => [k, o.end / o.start - 1]);
}
function renderYears() {
  const { p, res, bh } = state.last;
  const a = periodReturns(res.dates, res.eq, p.cap, (d) => d.slice(0, 4)), b = new Map(periodReturns(bh.dates, bh.eq, p.cap, (d) => d.slice(0, 4)));
  const mx = Math.max(0.05, ...a.map(([, v]) => Math.abs(v)), ...[...b.values()].map(Math.abs));
  const bar = (v, col) => `<div class="yb"><div class="ytrack" aria-hidden="true"><span style="background:${col};${v >= 0 ? "left:50%" : "right:50%"};width:${(Math.abs(v) / mx) * 50}%"></span></div><span class="${cls(v)}">${sgnPct(v)}</span></div>`;
  const first = res.dates[0].slice(0, 4), last = res.dates[res.dates.length - 1].slice(0, 4);
  $("#rt-yr").innerHTML = `<div class="tbox"><table class="yr"><thead><tr><th scope="col">年</th><th scope="col" style="text-align:left">戦略</th><th scope="col" style="text-align:left">買い持ち</th><th scope="col">差</th></tr></thead><tbody>${a.slice().reverse().map(([y, v]) => { const w = b.get(y) ?? 0; return `<tr><td class="m">${y}${y === first || y === last ? ' <span class="badge">一部</span>' : ""}</td><td class="tl" style="width:42%">${bar(v, v >= 0 ? "var(--up)" : "var(--dn)")}</td><td class="tl" style="width:42%">${bar(w, "var(--fnt)")}</td><td class="${cls(v - w)}">${sgnPt(v - w)}</td></tr>`; }).join("")}</tbody></table></div><p class="help" style="margin-top:8px">「一部」は、期間の途中で始まる・終わる年です。その年はその期間だけのリターンです。</p>`;
}
function renderDivs() {
  const el = $("#rt-dv"); if (!el) return;
  const { p, res, bh } = state.last, en = I18N.lang === "en", lab = (j, e) => (en ? e : j);
  if (!res.divOn) { el.innerHTML = `<div class="empty"><b>${lab("配当を含めずに計算しました", "Run without dividends")}</b>${p.div !== false && divState(p.sym) === "missing" ? lab(`${esc(p.sym)} の配当の履歴がありません。株価ライブラリで FMP から取り込み直すと表示されます。`, `No dividend history for ${esc(p.sym)}. Fetch it again from FMP in the Price library.`) : p.div === false ? lab("条件の「配当・分配金を含める」をオンにすると表示されます。", "Turn on “Include dividends” in the settings.") : lab("この銘柄には配当がありません。", "This symbol has no dividends.")}</div>`; return; }
  const by = {}, byB = {}; for (const x of res.divs) by[x.d.slice(0, 4)] = (by[x.d.slice(0, 4)] || 0) + x.cash; for (const x of bh.divs) byB[x.d.slice(0, 4)] = (byB[x.d.slice(0, 4)] || 0) + x.cash;
  const ys = [...new Set([...Object.keys(by), ...Object.keys(byB)])].sort(), mx = Math.max(1, ...ys.map((y) => Math.max(by[y] || 0, byB[y] || 0)));
  const ps = {}; for (const [d, v] of state.divs[p.sym].divs) if (d >= res.dates[0] && d <= res.dates[res.dates.length - 1]) ps[d.slice(0, 4)] = (ps[d.slice(0, 4)] || 0) + v;
  const first = res.dates[0].slice(0, 4), last = res.dates[res.dates.length - 1].slice(0, 4), tot = res.divs.reduce((a, x) => a + x.cash, 0), totB = bh.divs.reduce((a, x) => a + x.cash, 0);
  if (!ys.length) { el.innerHTML = `<div class="empty"><b>${lab("この期間に配当はありませんでした", "No dividends in this period")}</b></div>`; return; }
  el.innerHTML = `<div class="cbar"><span class="key"><i style="background:var(--pr)"></i>${lab("戦略が受け取った額", "Received by the strategy")}</span><span class="key"><i style="background:var(--fnt)"></i>${lab("買い持ちが受け取った額", "Received by buy & hold")}</span></div>
   <div class="pfbars">${ys.slice().reverse().map((y) => `<div class="pfbar dvbar"><span class="pfy">${y}${y === first || y === last ? `<small>${lab("一部", "part")}</small>` : ""}</span><div><div class="pftrack"><i style="width:${((by[y] || 0) / mx) * 100}%;background:var(--pr)"></i></div><div class="pftrack"><i style="width:${((byB[y] || 0) / mx) * 100}%;background:var(--fnt)"></i></div></div><span class="pfamt">${fmtUsd(by[y] || 0)}<br><small>${fmtUsd(byB[y] || 0)}</small></span></div>`).join("")}</div>
   <div class="tbox" style="margin-top:12px"><table class="yr"><thead><tr><th scope="col">${lab("年", "Year")}</th><th scope="col">${lab("1 株あたり", "Per share")}</th><th scope="col">${lab("戦略", "Strategy")}</th><th scope="col">${lab("買い持ち", "Buy & hold")}</th></tr></thead><tbody>${ys.slice().reverse().map((y) => `<tr><td class="m">${y}</td><td>${ps[y] != null ? "$" + ps[y].toFixed(4) : "—"}</td><td>${fmtUsd(by[y] || 0)}</td><td>${fmtUsd(byB[y] || 0)}</td></tr>`).join("")}</tbody><tfoot><tr><td style="font-weight:600">${lab("合計", "Total")}</td><td></td><td style="font-weight:600">${fmtUsd(tot)}</td><td style="font-weight:600">${fmtUsd(totB)}</td></tr></tfoot></table></div>
   <p class="help" style="margin-top:8px">${lab("権利落ち日の前日の終値で保有していれば、1 株あたりの額 × 株数を受け取り、その日の終値で再投資します。戦略が現金のときは受け取りません。再投資で株数が増えるので、買い持ちの配当は年々増えやすくなります。税金は含めていません。", "If shares are held at the close before the ex-date, the strategy receives the per-share amount times its shares and reinvests at that day's close. Nothing is received while in cash. Reinvesting adds shares, so buy & hold's dividends tend to grow. Taxes are not included.")}</p>`;
}
function renderMonths() {
  const { p, res } = state.last;
  const mr = periodReturns(res.dates, res.eq, p.cap, (d) => d.slice(0, 7)), by = {};
  for (const [k, v] of mr) (by[k.slice(0, 4)] ||= {})[parseInt(k.slice(5))] = v;
  const yr = periodReturns(res.dates, res.eq, p.cap, (d) => d.slice(0, 4)), ym = new Map(yr);
  const bg = (v) => { if (v == null || v === 0) return ""; const a = Math.min(1, Math.abs(v) / 0.08); return `background:color-mix(in srgb, ${v > 0 ? "var(--up)" : "var(--dn)"} ${Math.round(6 + a * 30)}%, var(--sf))`; };
  const ys = Object.keys(by).sort().reverse();
  $("#rt-mo").innerHTML = `<div class="tbox"><table class="mon"><thead><tr><th scope="col">年</th>${Array.from({ length: 12 }, (_, i) => `<th scope="col">${i + 1}月</th>`).join("")}<th scope="col">年間</th></tr></thead><tbody>${ys.map((y) => `<tr><td class="m">${y}</td>${Array.from({ length: 12 }, (_, i) => { const v = by[y][i + 1]; return `<td class="c" style="${bg(v)}">${v == null ? "" : sgn(v, Math.abs(v * 100).toFixed(1))}</td>`; }).join("")}<td class="${cls(ym.get(y))}" style="font-weight:500">${sgnPct(ym.get(y))}</td></tr>`).join("")}</tbody></table></div><p class="help" style="margin-top:8px">戦略の月間リターン（％）。色の濃さは 8％で頭打ちにしています。</p>`;
}
function renderTrades() {
  const t = state.last.res.trades;
  if (!t.length) { $("#rt-tr").innerHTML = `<div class="empty"><b>この条件では取引がありませんでした</b>期間を長くするか、条件をゆるめてください。</div>`; return; }
  const closed = t.filter((x) => !x.open), sum = closed.reduce((a, x) => a + x.pnl, 0);
  $("#rt-tr").innerHTML = `<div class="tbox"><table><thead><tr><th scope="col">エントリー</th><th scope="col">エグジット</th><th scope="col">買値</th><th scope="col">売値</th><th scope="col">損益</th><th scope="col">リターン</th><th scope="col">保有日数</th></tr></thead><tbody>${t.slice().reverse().map((r) => `<tr><td>${r.in}</td><td>${r.open ? `<span class="badge pr">未決済</span> ${esc(r.out.replace("（未決済）", ""))}` : esc(r.out)}</td><td>${usd2(r.pin)}</td><td>${usd2(r.pout)}</td><td class="${cls(r.pnl)}">${sgnUsd(r.pnl)}</td><td class="${cls(r.ret)}">${sgnPct(r.ret, 2)}</td><td>${r.days.toLocaleString()}</td></tr>`).join("")}</tbody>
  <tfoot><tr><td style="font-weight:600">決済 ${closed.length} 回の合計</td><td></td><td></td><td></td><td class="${cls(sum)}" style="font-weight:600">${sgnUsd(sum)}</td><td></td><td></td></tr></tfoot></table></div>`;
}
function renderCompare() {
  const base = readParams(), S = [20, 50, 100], Lg = [100, 150, 200];
  const err = validate({ ...base, strat: "sma", smaS: 20, smaL: 100 });
  if (err) { $("#rt-cmp").innerHTML = `<div class="empty"><b>比べられません</b>${esc(err)}</div>`; return; }
  const bhR = run({ ...base, strat: "bh" }, true), bc = bhR ? bhR.m.cagr : 0;
  const cells = {}; let best = -Infinity, bestK = "";
  for (const s of S) for (const l of Lg) if (s < l) { const r = run({ ...base, strat: "sma", smaS: s, smaL: l }, true); if (r) { cells[s + "/" + l] = r.m; if (r.m.cagr > best) { best = r.m.cagr; bestK = s + "/" + l; } } }
  $("#rt-cmp").innerHTML = `<p class="help" style="margin:0 0 8px">${esc(base.sym)} · ${esc(base.from)} 〜 ${esc(base.to)} の移動平均クロス。各マスは CAGR、買い持ちとの差、最大ドローダウン、シャープレシオです。買い持ちは CAGR ${sgnPct(bhR?.m.cagr)}、最大ドローダウン ${fmtPct(bhR?.m.mdd)}。</p>
  <div class="tbox"><table class="cmp"><thead><tr><th scope="col">短期 ＼ 長期</th>${Lg.map((l) => `<th scope="col">${l} 日</th>`).join("")}</tr></thead><tbody>${S.map((s) => `<tr><th scope="row" style="text-align:left;font-weight:500;color:var(--mut);padding:8px 12px;border-bottom:1px solid var(--bd)">${s} 日</th>${Lg.map((l) => { const c = cells[s + "/" + l]; if (!c) return `<td class="mu">—</td>`; const k = s + "/" + l; return `<td class="${k === bestK ? "best" : ""}"><div class="v ${cls(c.cagr)}">${sgnPct(c.cagr)}</div><div class="s">差 <span class="${cls(c.cagr - bc)}">${sgnPt(c.cagr - bc)}</span></div><div class="s">DD ${fmtPct(c.mdd, 0)} · SR ${fmtNum(c.sharpe)}</div>${k === bestK ? '<span class="badge pr" style="margin-top:4px">この期間で最高</span>' : ""}</td>`; }).join("")}</tr>`).join("")}</tbody></table></div>
  <p class="help" style="margin-top:8px">同じ期間で一番よかった組み合わせが、将来も優位を持つとは限りません。別の期間でも確かめてください。</p>`;
}
// ---------- rules written in words ----------
// Ideas drawn from Claude Trading Skills (market-breadth-analyzer, stockbee-momentum-burst-screener, exit-manager, ftd-detector).
const IDEA_TITLES = {
  ja: ["RSI(2) の押し目買い", "50 日高値ブレイク＋トレーリングストップ", "1 日 4% のモメンタム急騰", "200 日線とブレドスで持つ", "急落後のリバウンド"],
  en: ["RSI(2) pullback", "50-day breakout with a trailing stop", "4% one-day momentum burst", "200-day line with a breadth filter", "Rebound after a selloff"],
};
const IDEAS = {
  ja: [
    "RSI(2) が 10 以下で買い、終値が 5 日移動平均を上回ったら売る。終値が 200 日移動平均より上のときだけ買う。",
    "終値が過去 50 日の高値を上抜けたら買い、買ったあとの最高値から 10% 下がったら売る。",
    "1 日で 4% 以上上がり、出来高が前日より多い日に買う。5 営業日後に売る。損切りは 3%。",
    "終値が 200 日移動平均より上で、Breadth 200日 が 50% 以上のときだけ持つ。どちらかが崩れたら売る。",
    "20 日騰落率が -10% 以下になったあと、終値が 10 日移動平均を上抜けたら買う。利食い 8%、損切り 4%、最長 20 営業日。",
  ],
  en: [
    "Buy when RSI(2) is 10 or lower; sell when the close rises above the 5-day moving average. Only buy while the close is above the 200-day moving average.",
    "Buy when the close breaks above the prior 50-day high; sell when it falls 10% from the highest close since buying.",
    "Buy on a day that rises 4% or more on higher volume than the day before. Sell 5 trading days later. Stop loss 3%.",
    "Hold only while the close is above the 200-day moving average and Breadth 200-day is at least 50%. Sell when either fails.",
    "After the 20-day return falls to -10% or lower, buy when the close crosses above the 10-day moving average. Take profit 8%, stop loss 4%, hold at most 20 trading days.",
  ],
};
function renderIdeas() {
  const el = $("#rule-ideas"); if (!el) return;
  const en = I18N.lang === "en", T = en ? IDEA_TITLES.en : IDEA_TITLES.ja, cur = $("#rule-text").value.trim();
  el.innerHTML = T.map((t, i) => `<button type="button" data-i="${i}" title="${esc((en ? IDEAS.en : IDEAS.ja)[i])}" aria-pressed="${cur === IDEAS.ja[i] || cur === IDEAS.en[i]}">${esc(t)}</button>`).join("");
}
function renderStratOptions() {
  const sel = $("#strat"), cur = sel.value;
  sel.querySelectorAll("[data-dyn]").forEach((o) => o.remove());
  const og = document.createElement("optgroup"); og.label = "言葉で作ったルール"; og.dataset.dyn = "1";
  const add = (v, t) => { const o = document.createElement("option"); o.value = v; o.textContent = t; og.append(o); };
  if (state.draft) add("custom:draft", state.draft.name + "（未保存）");
  for (const x of state.rules) add("custom:" + x.id, x.name);
  add("new", "＋ 言葉で新しいルールを作る");
  sel.append(og);
  sel.value = [...sel.options].some((o) => o.value === cur) ? cur : sel.value;
  renderBuildPick();
}
function renderBuildPick() {
  const b = $("#b-rule"); if (!b) return;
  const en = I18N.lang === "en", v = $("#strat").value;
  const opts = [["new", en ? "+ New rule" : "＋ 新しいルール"]];
  if (state.draft) opts.push(["custom:draft", state.draft.name + (en ? " (unsaved)" : "（未保存）")]);
  for (const x of state.rules) opts.push(["custom:" + x.id, x.name]);
  b.innerHTML = opts.map(([k, t]) => `<option value="${esc(k)}">${esc(t)}</option>`).join("");
  b.value = v.startsWith("custom:") ? v : "new";
}
function buildSteps() {
  const o = currentRule(), hasText = $("#rule-text").value.trim().length > 5;
  const st = [!!state.recipe || hasText || !!o, hasText || !!o, !!o, !!(o && o.id !== "draft" && !o.dirty)];
  const cur = st.indexOf(false);
  ["#bs1", "#bs2", "#bs3", "#bs4"].forEach((id, i) => { const li = $(id); li.classList.toggle("done", st[i] && i !== cur); li.classList.toggle("on", i === cur); });
  $("#rule-panel").classList.toggle("ready", !!o);
}
function renderBuildKpis() {
  const box = $("#b-kpis"), r = state.last, o = currentRule();
  if (!box) return;
  if (!o || !r || !r.p.strat.startsWith("custom:")) { box.hidden = true; return; }
  const { m, mb, p, res } = r, en = I18N.lang === "en";
  const cell = (l, v, c, d) => `<div><div class="l">${l}</div><div class="v ${c}">${v}</div><div class="d">${d}</div></div>`;
  box.innerHTML = `<p class="cap">${esc(p.sym)} · ${res.dates[0]} – ${res.dates[res.dates.length - 1]}${en ? " · vs buy & hold" : " · 買い持ちとの比較"}</p>` + [
    cell("CAGR", sgnPct(m.cagr), cls(m.cagr), (en ? "B&H " : "買い持ち ") + sgnPct(mb.cagr)),
    cell(en ? "Max drawdown" : "最大ドローダウン", fmtPct(m.mdd), m.mdd < 0 ? "dn" : "", (en ? "B&H " : "買い持ち ") + fmtPct(mb.mdd)),
    cell(en ? "Trades" : "決済の回数", String(m.ntr), "", (en ? "Win rate " : "勝率 ") + fmtPct(m.win, 0)),
    cell(en ? "Time invested" : "保有比率", fmtPct(res.exposure, 0), "", en ? "Share of days held" : "期間のうち保有した日"),
  ].join("");
  box.hidden = false;
}
function currentRule() { const v = $("#strat").value; return v.startsWith("custom:") ? ruleById(v.slice(7)) : null; }
function renderRule() {
  const o = currentRule(), view = $("#rule-view");
  $("#rule-acts").hidden = !o; $("#rule-del").hidden = !o || o.id === "draft"; $("#rule-empty").hidden = !!o;
  renderBuildPick(); renderBuildKpis(); buildSteps();
  $("#rule-name").textContent = o ? o.name + (o.id === "draft" ? (I18N.lang === "en" ? " (unsaved)" : "（未保存）") : "") : "";
  $("#pc-sum").textContent = o ? (o.summary || o.name) : (I18N.lang === "en" ? "Write a rule in words in the Strategy builder." : "戦略ビルダーで、ルールを言葉で書いて作ります。");
  $("#rule-save").textContent = o && o.id === "draft" ? "このルールを保存" : "変更を保存";
  if (!o) { view.innerHTML = ""; return; }
  if (document.activeElement !== $("#rule-text")) $("#rule-text").value = o.text || "";
  view.innerHTML = "";
  view.append(RULES.render(o.rule, I18N.lang, () => { o.dirty = true; rerun(); }));
  const note = (cls, items) => { if (!items || !items.length) return; const ul = document.createElement("ul"); ul.className = "rule-notes " + cls; ul.setAttribute("data-noi18n", ""); for (const t of items) { const li = document.createElement("li"); li.textContent = t; ul.append(li); } view.append(ul); };
  if (o.summary) { const p = document.createElement("p"); p.className = "rule-sum"; p.setAttribute("data-noi18n", ""); p.textContent = o.summary; view.prepend(p); }
  note("warn", (o.unsupported || []).map((t) => (I18N.lang === "en" ? "Left out: " : "入れられなかった条件：") + t));
  note("", o.cautions);
}
function rerun() { const r = run(readParams(), true); if (r) showResult(r); }
async function makeRule() {
  const text = $("#rule-text").value.trim(), log = $("#rule-log"), btn = $("#rule-go");
  if (text.length < 6) { log.textContent = "ルールをもう少し詳しく書いてください。"; return; }
  btn.disabled = true;
  if (!state.sample && state.samplePromise) { log.textContent = "Claude に接続しています…"; await state.samplePromise; }
  if (!state.sample) { btn.disabled = false; log.textContent = "この表示では Claude を呼べないため、新しいルールは作れません。claude.ai のブラウザ版で開くと使えます。保存済みのルールはそのまま使えます。"; return; }
  log.textContent = "";
  const stop = startWorking();
  try {
    const q = RULES.prompt(text.slice(0, 2000), I18N.lang, state.recipe);
    let ans;
    try { ans = (await state.sample(q, { modelTier: "default", onText: ({ text: t }) => { working.chars = (t || "").length; } })).text; }
    catch (e) { if (e && e.code === "not_granted") { log.textContent = "Claude の利用が許可されませんでした。"; return; } if (e && e.code === "rate_limited") { log.textContent = "Claude が混み合っています。少し待ってからもう一度押してください。"; return; } throw e; }
    const got = RULES.parseAnswer(ans);
    state.draft = { id: "draft", name: got.rule.name, text, rule: got.rule, summary: got.summary, cautions: got.cautions, unsupported: got.unsupported, recipe: state.recipe ? state.recipe.id : undefined };
    renderStratOptions(); $("#strat").value = "custom:draft"; updateStratUI();
    log.textContent = "ルールができました。下で結果を確かめて、よければ保存してください。";
    requestAnimationFrame(() => $("#rule-panel").scrollIntoView({ block: "start", behavior: "smooth" }));
    rerun();
  } catch (e) { console.error(e); log.textContent = "ルールを組み立てられませんでした：" + ((e && e.message) || e); }
  finally { stop(); btn.disabled = false; }
}
// a visible, moving status while Claude works (the call can take 10 to 30 seconds)
const working = { chars: 0 };
function startWorking() {
  const en = I18N.lang === "en", t0 = Date.now(), box = $("#rule-working"), btn = $("#rule-go"), btnHtml = btn.innerHTML;
  const stages = en
    ? [[0, "Reading your rule"], [3, "Turning it into buy and sell parts"], [9, "Checking that this page can run it"], [18, "Still working, almost there"]]
    : [[0, "文を読んでいます"], [3, "買う条件と売る条件を部品にしています"], [9, "このページで動くか確かめています"], [18, "もう少しかかっています"]];
  working.chars = 0;
  $("#rule-empty").hidden = true; box.hidden = false;
  btn.setAttribute("aria-busy", "true"); btn.innerHTML = `<span class="spin" aria-hidden="true"></span>${en ? "Claude is building the rule…" : "Claude が組み立てています…"}`;
  const tick = () => {
    const s = Math.floor((Date.now() - t0) / 1000);
    let st = stages[0][1]; for (const [at, label] of stages) if (s >= at) st = label;
    if (working.chars > 0) st = en ? "Receiving the answer" : "答えを受け取っています";
    $("#rw-stage").textContent = st + "…";
    $("#rw-sub").textContent = (en ? `${s} s elapsed` : `${s} 秒経過`) + (working.chars > 0 ? (en ? ` · ${working.chars} characters` : ` · ${working.chars} 文字`) : en ? " · usually 10–30 seconds" : " · ふつう 10〜30 秒かかります");
  };
  tick(); const iv = setInterval(tick, 500);
  requestAnimationFrame(() => $("#rule-panel").scrollIntoView({ block: "start", behavior: "smooth" }));
  return () => { clearInterval(iv); box.hidden = true; btn.removeAttribute("aria-busy"); btn.innerHTML = btnHtml; renderRule(); };
}
async function saveRule() {
  const o = currentRule(); if (!o) return;
  const text = $("#rule-text").value.trim() || o.text;
  const rec = { id: o.id === "draft" ? "rule:" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) : o.id, saved: Date.now(), kind: "rule", name: o.name, text, rule: o.rule, summary: o.summary, cautions: o.cautions, unsupported: o.unsupported };
  state.rules = state.rules.filter((x) => x.id !== rec.id); state.rules.unshift(rec);
  if (o.id === "draft") state.draft = null;
  renderStratOptions(); $("#strat").value = "custom:" + rec.id; updateStratUI();
  if (!saving()) { toast("保存先が使えないため、このタブの間だけ残します"); return; }
  try { if (o.id !== "draft") await DB.deleteExp(rec.id); await DB.putExps([rec]); toast(`ルールを保存しました（${BACKEND_NAME[state.backend]}）`); }
  catch (e) { toast("ルールを保存できませんでした：" + e.message); }
}
async function deleteRule() {
  const o = currentRule(); if (!o || o.id === "draft") return;
  state.rules = state.rules.filter((x) => x.id !== o.id);
  renderStratOptions(); $("#strat").value = "sma"; updateStratUI(); rerun();
  try { if (saving()) await DB.deleteExp(o.id); toast("ルールを削除しました"); } catch (e) { toast("削除を保存できませんでした：" + e.message); }
}
// ---------- saving experiments ----------
async function saveExp() {
  const { p, m, mb, res } = state.last;
  const e = { id: "e" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), saved: Date.now(), p, title: title(p), range: [res.dates[0], res.dates[res.dates.length - 1]], m: { fin: m.fin, cagr: m.cagr, mdd: m.mdd, sharpe: m.sharpe, win: m.win, ntr: m.ntr }, bh: { cagr: mb.cagr, mdd: mb.mdd } };
  state.exps.unshift(e);
  renderExps();
  if (saving()) { await DB.putExps([e]); toast(`実験を保存しました（${BACKEND_NAME[state.backend]}）`); }
  else toast("保存先が使えないため、このタブの間だけ残します");
  renderExps();
}
function renderExps() {
  $("#n-ex").textContent = state.exps.length; $("#ex-count").textContent = state.exps.length ? "· " + state.exps.length + " 件" : "";
  if (!state.exps.length) { $("#ex-list").innerHTML = `<div class="empty"><b>保存した実験はまだありません</b>バックテストの結果の下にある「実験を保存」で、条件と成績を残せます。</div>`; return; }
  $("#ex-list").innerHTML = `<div class="scroll"><table><thead><tr><th scope="col">条件</th><th scope="col" class="tl">期間</th><th scope="col">CAGR</th><th scope="col">買い持ち比</th><th scope="col">最大 DD</th><th scope="col">シャープ</th><th scope="col">勝率</th><th scope="col">保存日時</th><th scope="col"><span class="sr">操作</span></th></tr></thead><tbody>${state.exps.map((e) => `<tr><td>${esc(e.title)}</td><td class="tl">${esc(e.range[0])} 〜 ${esc(e.range[1])}</td><td class="${cls(e.m.cagr)}">${sgnPct(e.m.cagr)}</td><td class="${cls(e.m.cagr - e.bh.cagr)}">${sgnPt(e.m.cagr - e.bh.cagr)}</td><td>${fmtPct(e.m.mdd)}</td><td>${fmtNum(e.m.sharpe)}</td><td>${fmtPct(e.m.win, 0)}</td><td>${new Date(e.saved).toLocaleString("ja-JP", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</td><td><button class="b sm" data-load="${esc(e.id)}">開く</button> <button class="b g" data-del="${esc(e.id)}" aria-label="${esc(e.title)} を削除">削除</button></td></tr>`).join("")}</tbody></table></div>`;
}
function applyParams(p) {
  const set = (id, v) => ($(id).value = v);
  setSym(p.sym); if (p.bench !== undefined) setBench(p.bench);
  if (p.strat && p.strat.startsWith("custom:") && !ruleById(p.strat.slice(7)) && p.rule) { state.draft = { id: "draft", name: p.ruleName || "ルール", text: "", rule: JSON.parse(JSON.stringify(p.rule)) }; renderStratOptions(); p = { ...p, strat: "custom:draft" }; }
  if (/^b(50|200|250)$/.test(p.strat) && !$(`#strat option[value=${p.strat}]`)) {
    // breadth strategies left the list; keep them reachable for experiments saved earlier
    const o = document.createElement("option"); o.value = p.strat; o.textContent = STRAT_NAME[p.strat].replace("Breadth", "Market Breadth"); $('#strat option[value="bh"]').after(o);
  }
  set("#strat", p.strat); set("#sma-s", p.smaS); set("#sma-l", p.smaL); set("#rsi-n", p.rsiN); set("#rsi-b", p.rsiB); set("#rsi-x", p.rsiX); set("#br-b", p.brB); set("#br-x", p.brX);
  $(`#lag input[value="${p.lag}"]`).checked = true; if ($("#bfill")) $("#bfill").value = p.bfill || "fixed"; $$("#per input").forEach((x) => (x.checked = x.value === p.per));
  set("#d-from", p.from); set("#d-to", p.to); set("#cap", p.cap); set("#cost", p.cost); if ($("#div-on")) $("#div-on").checked = p.div !== false; updateStratUI();
}

// ---------- library ----------
// Up to five symbols fit as buttons; past that a list scales better (and type-ahead works on a keyboard).
const SYM_BUTTONS = 5;
const lastSym = () => { try { return localStorage.getItem("cts-sym"); } catch { return null; } };
const getSym = () => $("#sym-sel")?.value || $("#sym input:checked")?.value || lastSym() || "SPY";
let wantSym = lastSym();
function setSym(v) { wantSym = v; const sel = $("#sym-sel"); if (sel) { if ([...sel.options].some((o) => o.value === v)) sel.value = v; return; } const r = $(`#sym input[value="${CSS.escape(v)}"]`); if (r) r.checked = true; }
function renderSymbols() {
  const cur = getSym();
  // SAMPLE is only there while no real symbol is loaded.
  const hasReal = Object.keys(state.series).some((s) => s !== SAMPLE);
  if (hasReal && state.series[SAMPLE]) { delete state.series[SAMPLE]; delete state.meta[SAMPLE]; }
  if (!hasReal && !state.series[SAMPLE]) loadSample();
  const rank = (s) => (s === SAMPLE ? 99 : STARTER.indexOf(s) + 1 || 50);
  const syms = Object.keys(state.series).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const real = syms.filter((s) => s !== SAMPLE);
  const pick = wantSym && syms.includes(wantSym) ? wantSym : cur !== SAMPLE && real.includes(cur) ? cur : real[0] || SAMPLE;
  $("#starter").hidden = real.length > 0;
  if (syms.length <= SYM_BUTTONS) {
    $("#sym").innerHTML = `<div class="seg sym" role="radiogroup" aria-labelledby="sym-lg">${syms.map((s) => `<label title="${esc(NAMES[s] || s)}"><input type="radio" name="sym" value="${esc(s)}"${s === pick ? " checked" : ""}><span>${esc(s)}</span></label>`).join("")}</div>`;
  } else {
    const opt = (s) => `<option value="${esc(s)}"${s === pick ? " selected" : ""}>${esc(s)}${NAMES[s] ? `　${esc(NAMES[s])}` : ""}</option>`;
    $("#sym").innerHTML = `<select id="sym-sel" class="in m" aria-labelledby="sym-lg">${syms.map(opt).join("")}</select>`;
  }
  $("#n-lib").textContent = real.length;
  renderBench(syms);
  applyPeriod();
  if (state.last && !state.series[state.last.p.sym]) { const r = run(readParams(), true); if (r) showResult(r); }
}
function renderLib() {
  const q = $("#lib-q").value.trim().toUpperCase();
  const all = Object.keys(state.series).filter((s) => s !== SAMPLE), syms = all.filter((s) => !q || s.includes(q) || (NAMES[s] || "").toUpperCase().includes(q));
  $("#lib-count").textContent = "· " + all.length + " 銘柄";
  const basis = { price: "価格のみ", adj: "配当調整済み", unk: "不明", sample: "合成", portfolio: "配当再投資（ポートフォリオ）" };
  $("#fmp-state").innerHTML = state.mcp ? `<span class="badge ok">FMP コネクタ使用可</span>` : `<span class="badge">FMP コネクタ未接続</span>`;
  $("#lib-note").textContent = state.mcp ? "" : (state.mcpNote || "");
  if (!all.length) { $("#lib-table").innerHTML = `<div class="empty"><b>まだ銘柄がありません</b>上の欄に銘柄コードを入れるか、「SPY・QQQ・IWM を入れる」を押して FMP から取り込んでください。</div>`; return; }
  if (!syms.length) { $("#lib-table").innerHTML = `<div class="empty"><b>「${esc(q)}」に合う銘柄はありません</b>上の欄から FMP で取り込めます。</div>`; return; }
  $("#lib-table").innerHTML = `<table class="symtab"><thead><tr><th scope="col">銘柄</th><th scope="col" class="tl">期間</th><th scope="col">日足</th><th scope="col" class="tl">価格の基準</th><th scope="col" class="tl">入手元</th><th scope="col" class="tl">このブラウザ</th><th scope="col"><span class="sr">操作</span></th></tr></thead><tbody>${syms.map((s) => {
    const d = state.series[s], m = state.meta[s] || {}, last = d.date[d.date.length - 1];
    const st = m.err ? `<span class="badge ng" title="${esc(m.err)}">保存エラー</span>` : m.saved ? `<span class="badge ok">保存済み</span>` : state.backend === "init" ? `<span class="badge">確認中</span>` : `<span class="badge wn">未保存</span>`;
    const upd = String(m.source || "").startsWith("FMP") ? `<button class="b sm" data-upd="${esc(s)}"${state.mcp ? "" : " disabled title='FMP コネクタが使えるときだけ動きます'"}>最新に更新</button>` : "";
    const rm = ` <button class="b g" data-rm="${esc(s)}" aria-label="${esc(s)} を削除">削除</button>`;
    return `<tr><td><span class="m" style="font-weight:500">${esc(s)}</span> <span class="mu">${esc(NAMES[s] || "")}</span></td><td class="tl" data-l="期間">${esc(d.date[0])} 〜 ${esc(last)}</td><td data-l="日足">${d.date.length.toLocaleString()}</td><td class="tl" data-l="価格の基準">${esc(basis[m.basis] || "—")}</td><td class="tl mu" data-l="入手元">${esc(m.source || "")}</td><td class="tl" data-l="このブラウザ">${st}</td><td>${upd}${rm}</td></tr>`;
  }).join("")}</tbody></table>`;
}
async function renderAkeInfo() {
  const mv = $("#to-ake"); if (mv) mv.hidden = state.backend !== "idb";
  const el = $("#ake-info"), badge = $("#ake-badge");
  const b = state.backend;
  badge.innerHTML = b === "ake" ? `<span class="badge ok">Ake に保存中</span>` : b === "idb" ? `<span class="badge ok">IndexedDB に保存中</span>` : b === "mem" ? `<span class="badge wn">保存なしで動作中</span>` : `<span class="badge">確認中</span>`;
  const diag = (state.diag || []).map((x) => `<tr><td>${esc(x.name)}</td><td class="tl">${x.ok ? `<span class="badge ok">OK</span>` : `<span class="badge ng">失敗</span>`}</td><td class="tl mu">${esc([x.note, x.ms != null ? x.ms + " ms" : ""].filter(Boolean).join(" · "))}</td></tr>`).join("");
  let lead = "";
  if (b === "init") lead = "保存先を確認しています。その間も、合成のサンプルデータでバックテストできます。";
  else if (b === "idb" && state.ake === "skip") lead = "このブラウザでは、以前から IndexedDB に株価、ブレドス、保存した実験を保存しています。データが見えなくならないよう、同じ保存先を使い続けます。";
  else if (b === "idb") lead = `Ake を起動できなかったため（${esc(state.akeErr || "")}）、ブラウザ標準の IndexedDB に保存しています。取り込んだ銘柄、ブレドス、保存した実験は、タブを閉じても残ります。Ake の対応ブラウザは Chrome の最新版と Safari 27 以降です。`;
  else if (b === "mem") lead = `このブラウザでは保存先を開けませんでした（${esc(state.loadErr || state.idbErr || state.akeErr || "")}）。保存なしで動いているので、取り込んだ銘柄や保存した実験はタブを閉じると消えます。「バックアップを書き出す」で手元に残せます。` + (state.canRetry ? `</p><p style="margin:8px 0 0"><button type="button" class="b" id="reopen">保存先をもう一度開く</button></p><p class="help" style="display:none">` : "");
  else {
    lead = "株価、ブレドス、保存した実験を、Parquet ファイル（OPFS）と Iceberg の目録（IndexedDB）として、このブラウザに保存しています。";
    if (state.migrateErr) lead += `</p><p class="help" style="font-size:13px;color:var(--ink);margin:8px 0 0"><span class="badge wn">移行待ち</span> 以前の保存データをまだ移せていません（${esc(state.migrateErr)}）。以前のデータは消えていません。次に開いたときにもう一度試します。`;
    try {
      const st = await state.Store.storageStatus();
      const parts = [];
      for (const t of await serial(() => state.store.tables())) parts.push(`<span class="m">${esc(t)}</span>`);
      lead += `</p><dl class="kv" style="margin-top:8px"><dt>使用量</dt><dd class="n">${st.usageBytes != null ? (st.usageBytes / 1048576).toFixed(1) + " MB" : "不明"}</dd><dt>永続化</dt><dd>${st.persisted ? "あり" : "なし（容量が足りないとブラウザが消すことがあります）"}</dd><dt>テーブル</dt><dd>${parts.join("、")}</dd></dl><p class="help" style="display:none">`;
    } catch (e) { console.warn(e); }
  }
  el.innerHTML = `<p class="help" style="font-size:13px;color:var(--ink);margin:0">${lead}</p><dl class="kv" style="margin-top:8px"><dt>ブラウザ</dt><dd>${esc(state.browser || browserName())}</dd><dt>このページの住所</dt><dd class="m" style="word-break:break-all">${esc(VISIT.origin)}</dd><dt>保存の記録</dt><dd>${VISIT.ok ? `${esc(visitFmt(VISIT.first))} から ${VISIT.count} 回目の表示` : `記録できません（${esc(VISIT.err || "")}）`}</dd></dl>${diag ? `<details class="diag"><summary>ブラウザの機能の確認結果</summary><div class="scroll"><table><thead><tr><th scope="col">確認した機能</th><th scope="col" class="tl">結果</th><th scope="col" class="tl">詳細</th></tr></thead><tbody>${diag}</tbody></table></div></details>` : ""}`;
}
const FMP_ERR = {
  needs_reauth: "FMP の接続が切れています。claude.ai の設定 → コネクタで接続し直してください。",
  server_not_connected: "FMP コネクタがつながっていません。claude.ai の設定 → コネクタを確認してください。",
  selection_required: "FMP のコネクタが複数あります。表示された選択画面でどれを使うか選んでください。",
  not_in_manifest: "このページでは FMP の利用が許可されていません。",
  approval_required: "FMP を使うには許可が必要です。もう一度押すと確認が出ます。",
  blocked_by_policy: "FMP のこのツールは、このページからは使えません。",
  server_unavailable: "FMP が応答しませんでした。少し待ってからもう一度押してください。",
  not_granted: "このページではコネクタを使えません。", capability_disabled: "このページではコネクタを使えません。",
};
const fmpMsg = (e) => (e && e.code === "held_export" && e.message) || FMP_ERR[e && e.code] || "取得できませんでした：" + ((e && e.message) || (e && e.code) || "不明");
// The connector's answer can arrive as structured content, as one JSON text block, or as several text blocks
// (one per row, or wrapped in an object). Collect every row-like object wherever it sits.
function fmpRows(result, sym) {
  const rows = [], seen = new Set(); let saw = false;
  const isRow = (x) => x && typeof x === "object" && !Array.isArray(x) && /^\d{4}-\d{2}-\d{2}/.test(String(x.date)) && (x.close != null || x.price != null);
  const visit = (v, d) => {
    if (v == null || d > 6) return;
    if (typeof v === "string") { const t = v.trim(); if (/^[\[{]/.test(t)) { try { visit(JSON.parse(t), d + 1); } catch { } } return; }
    if (Array.isArray(v)) { saw = true; for (const x of v) visit(x, d + 1); return; }
    if (typeof v !== "object") return;
    if (seen.has(v)) return; seen.add(v);
    if (isRow(v)) { rows.push(v); return; }
    saw = saw || Object.keys(v).length === 0;
    for (const k of Object.keys(v)) if (k !== "cache") visit(v[k], d + 1);
  };
  if (result && typeof result === "object" && ("payload" in result || "content" in result)) {
    visit(result.structuredContent, 0); visit(result.payload, 0);
    for (const c of result.content || []) if (c && c.type === "text") visit(c.text, 0);
  } else visit(result, 0);
  if (!rows.length && !saw) {
    const txt = result && Array.isArray(result.content) ? result.content.filter((c) => c && c.type === "text").map((c) => c.text).join(" ") : "";
    if (/no data|not found|invalid|empty/i.test(txt) || txt.trim() === "") return [];
    const e = new Error("想定外の形の応答でした（" + txt.slice(0, 80) + "）"); e.code = "shape"; throw e;
  }
  const out = new Map();
  for (const x of rows) {
    if (x.symbol && String(x.symbol).toUpperCase() !== sym) continue;
    const c = +(x.close ?? x.price), o = +(x.open ?? c), h = +(x.high ?? Math.max(o, c)), l = +(x.low ?? Math.min(o, c));
    if (!(c > 0 && o > 0 && h > 0 && l > 0)) continue;
    const date = String(x.date).slice(0, 10); out.set(date, { date, open: o, high: h, low: l, close: c, volume: +x.volume || 0 });
  }
  return [...out.values()];
}
// one call returns at most ~5000 rows, so ask for spans of 4 years and split a span when the answer is too large
async function fmpRange(sym, from, to, depth = 0) {
  try {
    const r = await state.mcp.callTool("FMP", "chart", { endpoint: "historical-price-eod-full", symbol: sym, from_date: from, to_date: to });
    return fmpRows(r, sym);
  } catch (e) {
    if (e && e.code === "response_too_large" && depth < 4 && from < to) {
      const mid = new Date((Date.parse(from) + Date.parse(to)) / 2).toISOString().slice(0, 10);
      return [...(await fmpRange(sym, from, mid, depth + 1)), ...(await fmpRange(sym, addDays(mid, 1), to, depth + 1))];
    }
    throw e;
  }
}
async function fmpHistory(sym, startLimit, onProgress) {
  const all = new Map(); let to = todayStr(), empty = 0;
  while (to > startLimit) {
    let from = addYears(to, -4); if (from < startLimit) from = startLimit;
    onProgress && onProgress(`${from} 〜 ${to} を取得中（ここまで ${all.size.toLocaleString()} 日分）`);
    const rows = await fmpRange(sym, from, to);
    for (const r of rows) all.set(r.date, r);
    if (!rows.length) { if (++empty >= 2 || all.size) break; } // nothing before the listing date
    to = addDays(from, -1);
  }
  return [...all.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}
// Per-share cash dividends by ex-date (split-adjusted) from the connector's calendar tool.
async function fmpDividends(sym) {
  const r = await state.mcp.callTool("FMP", "calendar", { endpoint: "dividends-company", symbol: sym, limit: 1000 });
  // A tool error, or an answer with no list in it, is a failed fetch, never "no dividends".
  if (!r || r.isError === true) { const t = r && (r.content || []).map((c) => c && c.text).filter(Boolean).join(" "); throw new Error(t ? String(t).slice(0, 160) : "dividend fetch failed"); }
  const out = new Map(), seen = new Set(); let lists = 0, notFound = false;
  const visit = (v, d) => {
    if (v == null || d > 6) return;
    if (typeof v === "string") { const t = v.trim(); if (/^[\[{]/.test(t)) { try { visit(JSON.parse(t), d + 1); } catch { } } return; }
    if (Array.isArray(v)) { lists++; for (const x of v) visit(x, d + 1); return; }
    if (typeof v !== "object" || seen.has(v)) return; seen.add(v);
    // The connector answers {"status":"not_found", ...} for a fund that has never paid (GLD): no dividends, not a failure.
    if (v.status === "not_found" && (!v.endpoint || v.endpoint === "dividends-company")) { notFound = true; return; }
    if (/^\d{4}-\d{2}-\d{2}/.test(String(v.date)) && (v.adjDividend != null || v.dividend != null)) {
      if (v.symbol && String(v.symbol).toUpperCase() !== sym) return;
      const a = +(v.adjDividend ?? v.dividend); if (a > 0) out.set(String(v.date).slice(0, 10), Math.round(a * 1e6) / 1e6); return;
    }
    for (const k of Object.keys(v)) visit(v[k], d + 1);
  };
  if (r && typeof r === "object" && ("payload" in r || "content" in r)) { visit(r.structuredContent, 0); visit(r.payload, 0); for (const c of r.content || []) if (c && c.type === "text") visit(c.text, 0); } else visit(r, 0);
  if (!out.size && !lists && !notFound) throw new Error("unexpected response (no dividend list)");
  return [...out.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
}
async function loadDividends(sym) {
  const divs = await fmpDividends(sym);
  state.divs[sym] = { divs, saved: Date.now() };
  if (saving()) { try { await DB.putExps([{ id: "div:" + sym, saved: Date.now(), kind: "div", sym, divs }]); } catch (e) { console.warn("save dividends", sym, e); } }
  return divs;
}
async function addFromFmp(e, preset) {
  e && e.preventDefault();
  const log = preset ? preset.log : $("#fmp-log"), btn = preset ? preset.btn : $("#fmp-go");
  const syms = preset ? preset.syms : [...new Set($("#fmp-sym").value.toUpperCase().split(/[\s,、，;]+/).filter(Boolean))];
  if (!syms.length || syms.some((x) => !/^[A-Z0-9.\-^]{1,12}$/.test(x))) { log.textContent = "銘柄コードは英数字（12 文字まで）で入れてください。複数はカンマか空白で区切ります。"; return; }
  if (syms.length > 20) { log.textContent = "一度に取り込めるのは 20 銘柄までです。"; return; }
  if (!state.mcp) { log.textContent = "このページでは FMP コネクタが使えません。「データと検証」の「FMP の準備」を見て、Claude に FMP コネクタを追加してください。"; return; }
  const span = preset ? "all" : $("#fmp-span").value, start = span === "all" ? "1985-01-01" : addYears(todayStr(), -parseInt(span));
  btn.disabled = true;
  const done = [], failed = [];
  const show = (cur) => {
    const lis = [...done.map((r) => r.msg), ...failed.map((r) => r.msg)];
    if (syms.length === 1) { log.textContent = cur || lis[0] || ""; return; }
    log.innerHTML = (cur ? `<span>${esc(cur)}</span>` : `<span>${syms.length} 銘柄中 ${done.length} 銘柄を取り込みました。</span>`) + (lis.length ? `<ul class="fmp-res">${lis.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>` : "");
  };
  try {
    for (const [i, sym] of syms.entries()) {
      const tag = syms.length > 1 ? `（${i + 1}/${syms.length}）` : "";
      try {
        const rows = await fmpHistory(sym, start, (m) => show(`${sym}：${m}${tag}`));
        if (rows.length < 30) { failed.push({ sym, msg: rows.length ? `${sym} は ${rows.length} 日分しかありませんでした。30 日分以上が必要です。` : `${sym} のデータが見つかりませんでした。銘柄コードを確かめてください。` }); continue; }
        const meta = { basis: "price", source: `FMP（${todayStr()} 取得）` };
        state.series[sym] = toSeries(rows.slice());
        state.meta[sym] = { ...meta, updated: Date.now(), saved: false };
        show(`${sym}：${rows.length.toLocaleString()} 日分を保存中…${tag}`);
        try { if (await within(30000, savePrices(sym, rows, meta, true), sym + " の保存")) state.meta[sym].saved = true; } catch (er) { console.error("save", sym, er); state.meta[sym].err = String(er && er.message || er); }
        let dv = null; try { show(`${sym}：配当の履歴を取得中…${tag}`); dv = await loadDividends(sym); } catch (er) { console.warn("dividends", sym, er); }
        done.push({ sym, msg: `${sym}：${rows[0].date} 〜 ${rows[rows.length - 1].date} の ${rows.length.toLocaleString()} 日分を取り込みました${dv ? `（配当 ${dv.length} 回分）` : ""}${state.meta[sym].saved ? `（${BACKEND_NAME[state.backend]} に保存済み）` : "（保存できなかったため、このタブの間だけ使えます）"}。` });
        renderSymbols(); renderLib(); renderAkeInfo();
      } catch (er) { console.error(er); failed.push({ sym, msg: `${sym}：` + fmpMsg(er) }); }
    }
    show("");
    if (done.length && syms.length === 1) log.textContent += "バックテストの銘柄に追加しています。";
    if (!preset) $("#fmp-sym").value = failed.map((r) => r.sym).join(", ");
    if (preset && done.length) { wantSym = done[0].sym; renderSymbols(); const r = run(readParams(), true); if (r) showResult(r); }
  } finally { btn.disabled = false; }
}
async function refreshFromFmp(sym) {
  const s = state.series[sym], last = s.date[s.date.length - 1], from = addDays(last, 1), to = todayStr();
  if (from > to) { toast("すでに最新です"); return; }
  toast(`${sym} を FMP から取得中…`);
  try {
    const rows = (await fmpRange(sym, from, to)).filter((x) => x.date > last);
    if (!rows.length) { toast("新しい日足はありませんでした"); return; }
    const all = [...Array.from({ length: s.date.length }, (_, i) => ({ date: s.date[i], open: s.open[i], high: s.high[i], low: s.low[i], close: s.close[i], volume: s.volume[i] })), ...rows];
    state.series[sym] = toSeries(all);
    const meta = { basis: "price", source: "FMP（" + rows[rows.length - 1].date + " まで）" };
    if (saving()) await DB.appendPrices(sym, rows, meta);
    state.meta[sym] = { ...state.meta[sym], ...meta, updated: Date.now() };
    try { await loadDividends(sym); } catch (er) { console.warn("dividends", sym, er); }
    toast(`${sym} に ${rows.length} 日分を追加しました`);
    renderLib(); renderSymbols(); renderAkeInfo();
  } catch (e) {
    toast(fmpMsg(e));
  }
}
async function importCsv() {
  const f = $("#imp-file").files[0], name = $("#imp-name").value.trim().toUpperCase(), log = $("#imp-log");
  if (!/^[A-Z0-9.\-]{1,12}$/.test(name)) { log.textContent = "表示名は英数字（12 文字まで）にしてください。"; return; }
  if (!f) { log.textContent = "ファイルを選んでください。"; return; }
  if (f.size > 20 * 1048576) { log.textContent = "20 MB を超えています。"; return; }
  if (name === SAMPLE) { log.textContent = "SAMPLE はサンプル用の名前なので使えません。"; return; }
  const { head, rows } = parseCsv(await f.text()), lc = head.map((h) => h.toLowerCase()), ix = (k) => lc.indexOf(k);
  if (["date", "open", "high", "low", "close"].some((k) => ix(k) < 0)) { log.textContent = "見出しに date,open,high,low,close が必要です。"; return; }
  let bad = 0;
  const out = rows.map((c) => { const r = { date: (c[ix("date")] || "").trim().slice(0, 10), open: +c[ix("open")], high: +c[ix("high")], low: +c[ix("low")], close: +c[ix("close")], volume: ix("volume") >= 0 ? +c[ix("volume")] || 0 : 0 }; if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !(r.open > 0 && r.close > 0 && r.high > 0 && r.low > 0)) { bad++; return null; } return r; }).filter(Boolean);
  const uniq = [...new Map(out.map((r) => [r.date, r])).values()];
  if (uniq.length < 30) { log.textContent = "使える行が 30 行未満でした。"; return; }
  state.series[name] = toSeries(uniq.slice());
  const meta = { basis: $("#imp-basis").value, source: "CSV（" + f.name + "）" };
  state.meta[name] = { ...meta, updated: Date.now(), saved: false };
  try { if (await savePrices(name, uniq, meta, true)) state.meta[name].saved = true; } catch (e) { state.meta[name].err = String(e && e.message || e); }
  log.textContent = `${uniq.length.toLocaleString()} 行を取り込みました${bad ? `（読めなかった行 ${bad}）` : ""}。`;
  renderSymbols(); renderLib(); renderAkeInfo();
}
async function removeSym(sym) {
  delete state.series[sym]; delete state.meta[sym];
  await DB.deleteSymbol(sym);
  if (state.divs[sym]) { delete state.divs[sym]; try { await DB.deleteExp("div:" + sym); } catch { } }
  renderSymbols(); renderLib(); renderAkeInfo(); toast(sym + " を削除しました");
}
function backupJson() {
  const out = { app: "cts-backtest-lab", version: 1, exported: new Date().toISOString(), prices: {}, meta: state.meta, breadth: state.breadth ? state.breadth.dates.map((d) => ({ date: d, ...state.breadth.map.get(d) })) : null, experiments: state.exps, rules: state.rules, mycards: state.mycards };
  for (const [s, d] of Object.entries(state.series)) out.prices[s] = { date: d.date, open: [...d.open], high: [...d.high], low: [...d.low], close: [...d.close], volume: [...d.volume] };
  return JSON.stringify(out);
}
async function restoreJson(file) {
  const j = JSON.parse(await file.text());
  if (j.app !== "cts-backtest-lab" || !j.prices) throw new Error("このアプリのバックアップではありません");
  for (const [s, d] of Object.entries(j.prices)) {
    if (!/^[A-Z0-9.\-]{1,12}$/.test(s) || !Array.isArray(d.date)) continue;
    const rows = jsonToRows(d).filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date) && r.close > 0);
    state.series[s] = toSeries(rows.slice());
    const m = j.meta && j.meta[s] || {}; const meta = { basis: ["price", "adj", "unk"].includes(m.basis) ? m.basis : "unk", source: String(m.source || "バックアップ").slice(0, 80) };
    state.meta[s] = { ...meta, saved: false };
    try { if (await savePrices(s, rows, meta, true)) state.meta[s].saved = true; } catch (e) { state.meta[s].err = String(e && e.message || e); }
  }
  if (Array.isArray(j.experiments)) {
    const have = new Set(state.exps.map((e) => e.id)), added = [];
    for (const e of j.experiments) { if (!e || typeof e.id !== "string" || have.has(e.id) || !e.p || !e.m) continue; state.exps.push(e); added.push(e); }
    state.exps.sort((a, b) => b.saved - a.saved);
    if (added.length) await DB.putExps(added);
  }
  if (Array.isArray(j.rules)) {
    const have = new Set(state.rules.map((x) => x.id)), added = [];
    for (const o of j.rules) { if (!o || typeof o.id !== "string" || !o.id.startsWith("rule:") || have.has(o.id) || RULES.check(o.rule).length) continue; state.rules.push(o); added.push(o); }
    if (added.length) await DB.putExps(added);
    renderStratOptions();
  }
  if (Array.isArray(j.mycards)) { const added = []; for (const o of j.mycards) { if (!o || typeof o.id !== "string" || !o.id.startsWith("card:") || state.mycards.some((x) => x.id === o.id) || RULES.check(o.rule).length) continue; state.mycards.push(o); added.push(o); } if (added.length) await DB.putExps(added); }
  renderSymbols(); renderLib(); renderExps(); renderAkeInfo();
}
async function offerFile(filename, text, mime) {
  if (state.dl) {
    try { await state.dl.save({ filename, data: new Blob([text], { type: mime }) }); return; } catch (e) { if (e && e.code === "cancelled") return; console.warn(e); }
  }
  try { await navigator.clipboard.writeText(text); toast("ファイルを保存できないため、内容をクリップボードにコピーしました"); } catch { toast("このページではファイルを書き出せませんでした"); }
}

// ---------- form wiring ----------
function updateStratUI() {
  const v = $("#strat").value, custom = v === "new" || v.startsWith("custom:");
  $("#p-sma").hidden = v !== "sma"; $("#p-rsi").hidden = v !== "rsi"; $("#p-br").hidden = !(v === "b50" || v === "b200" || v === "b250");
  $("#p-custom").hidden = !custom;
  { const cmp = $('[data-rt="cmp"]'); cmp.hidden = v !== "sma"; if (cmp.hidden && cmp.getAttribute("aria-selected") === "true") $('[data-rt="eq"]').click(); }
  $("#strat-desc").textContent = v === "new" ? "やりたい売買を言葉で書くと、Claude がこのページのルールに組み立てます。" : custom ? "言葉から作ったルールです。下の数字はその場で直せます。" : STRAT[v];
  renderRule();
  const o = custom ? currentRule() : null;
  $("#br-need").hidden = !(o && RULES.usesBreadth(o.rule) && !state.breadth);
  $("#pc-br").hidden = $("#br-need").hidden;
}
function applyPeriod() {
  const per = $("#per input:checked")?.value, sym = getSym(); const s = state.series[sym];
  if (!per || !s) return; const [a, b] = periodRange(per, s); $("#d-from").value = a; $("#d-to").value = b;
}
// ---------- wiring ----------
const DEFAULTS = { sym: "SPY", strat: "sma", smaS: 50, smaL: 200, rsiN: 14, rsiB: 30, rsiX: 70, brB: 55, brX: 45, lag: 1, per: "20y", cap: 100000, cost: 5 };
function resetForm() {
  const s = state.series.SPY, [a, b] = s ? periodRange("20y", s) : ["", ""];
  applyParams({ ...DEFAULTS, from: a, to: b }); $("#run-msg").textContent = "";
}
function tabs(list, onShow) {
  function select(b) { list.forEach((x) => { const on = x === b; x.setAttribute("aria-selected", on); x.tabIndex = on ? 0 : -1; }); onShow(b); }
  list.forEach((b, i) => {
    b.addEventListener("click", () => select(b));
    b.addEventListener("keydown", (e) => {
      const k = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; let t;
      if (k) t = list[(i + k + list.length) % list.length]; else if (e.key === "Home") t = list[0]; else if (e.key === "End") t = list[list.length - 1];
      if (t) { e.preventDefault(); select(t); t.focus(); }
    });
  });
  return select;
}
const showView = tabs($$("nav [data-view]"), (b) => {
  for (const x of $$("nav [data-view]")) $("#v-" + x.dataset.view).hidden = x !== b;
  if (b.dataset.view === "lib") renderAkeInfo();
  if (b.dataset.view === "bt") { drawEq(); drawDd(); }
  if (b.dataset.view === "build") { renderRule(); nbInit(); }
  if (b.dataset.view === "cards") renderCards();
  if (b.dataset.view === "pf") renderPf();
  if (b.dataset.view === "pg") renderPg();
});
tabs($$("[data-rt]"), (b) => {
  $$(".rt").forEach((x) => (x.hidden = x.id !== "rt-" + b.dataset.rt));
  const v = b.dataset.rt; if (v === "dv") renderDivs(); if (v === "eq") drawEq(); if (v === "dd") drawDd(); if (v === "cmp") renderCompare();
});
$("#strat").addEventListener("change", () => { updateStratUI(); if ($("#strat").value === "new") { showView($("#t-build")); $("#rule-text").focus({ preventScroll: true }); } });

// ---------- idea notebook (trade-hypothesis-ideator, Claude Trading Skills, MIT) ----------
const NB = { data: null, loading: null, open: null };
const NB_EN = {
  role: { "選別": "Selection", "売買": "Timing", "配分": "Allocation", "執行": "Execution" },
  tier: { "日足": "Daily prices", "公表履歴": "Published history", "専門": "Specialist data" },
  dist: { "近似": "Close match", "転用": "Adapted", "着想": "Inspired" },
};
function nbLoad() {
  if (NB.data) return Promise.resolve(NB.data);
  if (!NB.loading) NB.loading = fetch("data/ideas.json").then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }).then((d) => (NB.data = d)).catch((e) => { NB.loading = null; throw e; });
  return NB.loading;
}
function nbName(c) { return I18N.lang === "en" && c.en && c.en[0] ? c.en[0] : c.name; }
function nbMeta(c) {
  const en = I18N.lang === "en";
  const t = (k, v) => (en ? NB_EN[k][v] || v : v);
  return [en && c.en && c.en[1] ? c.en[1] : c.horizon, t("role", c.role), t("tier", c.data_tier), t("dist", c.distance)].join(" · ");
}
function nbRenderTools() {
  const d = NB.data, en = I18N.lang === "en", sel = $("#nb-ch"), cur = sel.value;
  sel.innerHTML = `<option value="">${en ? "All chapters" : "すべての章"}</option>` + Object.keys(d.chapters).map((k) => `<option value="${k}">${k} — ${esc(en ? d.chapters_en[k] || d.chapters[k] : d.chapters[k])}</option>`).join("");
  sel.value = cur;
}
function nbRenderList() {
  const d = NB.data; if (!d) return;
  const en = I18N.lang === "en", ch = $("#nb-ch").value, here = $("#nb-here").checked, q = $("#nb-q").value.trim().toLowerCase();
  const hit = d.cards.filter((c) => (!ch || c.chapter === ch) && (!here || c.here) &&
    (!q || [c.id, c.name, c.category, c.hypothesis, c.rule, c.en && c.en[0]].join(" ").toLowerCase().includes(q)));
  $("#nb-count").textContent = en ? `${hit.length} of ${d.cards.length} recipes` : `${d.cards.length} 件中 ${hit.length} 件`;
  $("#nb-list").innerHTML = hit.map((c) => `<button type="button" data-nb="${c.id}"><b>${c.id}　${esc(nbName(c))}</b><span>${esc(c.hypothesis)}</span><small>${esc(nbMeta(c))}</small></button>`).join("") ||
    `<p class="help" style="padding:10px">${en ? "No recipe matches." : "当てはまるレシピがありません。"}</p>`;
}
function nbShow(id) {
  const d = NB.data, c = d && d.cards.find((x) => x.id === id); if (!c) return;
  const en = I18N.lang === "en", box = $("#nb-card");
  NB.open = id;
  const L = en ? ["Hypothesis", "Rule", "Requirements and pitfalls", "Comparator and rejection", "Sources", "Build a rule from this idea", "Back to the list", "Recipe text is in Japanese, as in the original notebook.", "Edit the text first"]
               : ["仮説", "ルール", "必要なデータと落とし穴", "比べる相手と棄却の条件", "出典", "このアイデアで組み立てる", "一覧に戻る", "", "文を直してから組み立てる"];
  const srcs = (c.source_ids || []).map((s) => d.sources[s]).filter(Boolean).map((s) => `<li>${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>` : esc(s.title)}（${esc(s.by)}）</li>`).join("");
  box.innerHTML = `<h4>${c.id}　${esc(nbName(c))}</h4>${en && c.en && c.en[0] ? `<div class="meta" lang="ja">${esc(c.name)}</div>` : ""}<div class="meta">${esc(nbMeta(c))}${c.here ? "" : en ? " · hard to test on this page" : " · この画面では再現しにくい"}</div>
    ${L[7] ? `<p class="help" style="margin:0">${L[7]}</p>` : ""}
    <dl lang="ja"><dt lang="${en ? "en" : "ja"}">${L[0]}</dt><dd>${esc(c.hypothesis)}</dd><dt lang="${en ? "en" : "ja"}">${L[1]}</dt><dd>${esc(c.rule)}</dd><dt lang="${en ? "en" : "ja"}">${L[2]}</dt><dd>${esc(c.requirements_and_pitfalls)}</dd><dt lang="${en ? "en" : "ja"}">${L[3]}</dt><dd>${esc(c.comparator_and_rejection)}</dd>${srcs ? `<dt lang="${en ? "en" : "ja"}">${L[4]}</dt><dd><ul>${srcs}</ul></dd>` : ""}</dl>
    <div class="acts"><button type="button" class="b p" data-nb-use="${c.id}" data-nb-go>${L[5]}</button><button type="button" class="b" data-nb-use="${c.id}">${L[8]}</button><button type="button" class="b g" data-nb-back>${L[6]}</button></div>`;
  box.hidden = false; $("#nb-list").hidden = true; $(".nb-tools").hidden = true; $("#nb-count").hidden = true;
  box.scrollIntoView({ block: "nearest", behavior: "smooth" });
}
function nbBack() { $("#nb-card").hidden = true; $("#nb-list").hidden = false; $(".nb-tools").hidden = false; $("#nb-count").hidden = false; NB.open = null; }
function setRecipe(c) {
  state.recipe = c || null;
  const el = $("#rule-src");
  if (!c) { el.hidden = true; el.innerHTML = ""; return; }
  const en = I18N.lang === "en";
  el.innerHTML = `<span>${en ? "Based on notebook recipe" : "アイデア帳のレシピを参考にしています："} ${c.id}　${esc(nbName(c))}</span><button type="button" data-nb-clear aria-label="${en ? "Stop using this recipe" : "レシピの参照をやめる"}">×</button>`;
  el.hidden = false;
}
function nbInit() {
  if (!nbInit.done) { nbInit.done = true; if (matchMedia("(max-width:999px)").matches && !NB.open) $("#nb-det").open = false; }
  if (NB.data || NB.loading) return;
  $("#nb-count").textContent = I18N.lang === "en" ? "Loading the notebook…" : "アイデア帳を読み込んでいます…";
  nbLoad().then(() => { nbRenderTools(); nbRenderList(); $("#nb-total").textContent = I18N.lang === "en" ? NB.data.cards.length + " recipes" : NB.data.cards.length + " 件"; }).catch((e) => { $("#nb-count").textContent = (I18N.lang === "en" ? "Could not load the notebook: " : "アイデア帳を読み込めませんでした：") + e.message; });
}
$("#nb-ch").addEventListener("change", nbRenderList);
$("#nb-here").addEventListener("change", nbRenderList);
$("#nb-q").addEventListener("input", nbRenderList);
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-nb]"); if (b) { nbShow(b.dataset.nb); return; }
  if (e.target.closest("[data-nb-back]")) { nbBack(); return; }
  if (e.target.closest("[data-nb-clear]")) { setRecipe(null); return; }
  const u = e.target.closest("[data-nb-use]");
  if (u) {
    const c = NB.data.cards.find((x) => x.id === u.dataset.nbUse); if (!c) return;
    const mobile = matchMedia("(max-width:999px)").matches, go = u.hasAttribute("data-nb-go");
    setRecipe(c); $("#rule-text").value = c.rule; renderIdeas(); nbBack();
    if (mobile) $("#nb-det").open = false;
    $("#rule-log").textContent = "レシピのルールを入れました。書き換えてもかまいません。組み立てるときは、注意点と棄却の条件も Claude に渡します。"; buildSteps();
    requestAnimationFrame(() => {
      if (go) makeRule();
      else { $("#write-panel").scrollIntoView({ block: "start", behavior: "smooth" }); if (!mobile) $("#rule-text").focus({ preventScroll: true }); }
    });
  }
});
function nbGuide() { $("#nb-guide").href = `https://tradermonty.github.io/claude-trading-skills/${I18N.lang === "en" ? "en" : "ja"}/skills/trade-hypothesis-ideator/`; }
nbGuide();
document.addEventListener("langchange", () => { nbGuide(); if (!NB.data) return; nbRenderTools(); nbRenderList(); if (NB.open) nbShow(NB.open); if (state.recipe) setRecipe(state.recipe); });
$("#rule-go").addEventListener("click", makeRule);
$("#b-rule").addEventListener("change", () => {
  const v = $("#b-rule").value;
  $("#strat").value = v; if (v === "new") { $("#rule-text").value = ""; setRecipe(null); renderIdeas(); $("#rule-log").textContent = ""; }
  updateStratUI(); if (v !== "new") rerun();
});
$("#rule-text").addEventListener("input", buildSteps);
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-goto-build]")) { showView($("#t-build")); window.scrollTo({ top: 0 }); }
  if (e.target.closest("[data-goto-nb]")) { $("#nb-box").scrollIntoView({ block: "start", behavior: "smooth" }); }
});
$("#rule-try").addEventListener("click", () => { showView($("#t-bt")); rerun(); requestAnimationFrame(() => ($("#kpis") || document.body).scrollIntoView({ block: "start", behavior: "smooth" })); });
$("#rule-save").addEventListener("click", saveRule);
$("#rule-del").addEventListener("click", deleteRule);
$("#rule-ideas").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-i]"); if (!b) return;
  const L = I18N.lang === "en" ? IDEAS.en : IDEAS.ja, ta = $("#rule-text");
  ta.value = L[+b.dataset.i]; setRecipe(null); renderIdeas();
  ta.focus({ preventScroll: true }); ta.scrollIntoView({ block: "nearest", behavior: "smooth" });
  $("#rule-log").textContent = "例を入れました。必要なら書き換えて「Claude にルールを組み立ててもらう」を押してください。"; buildSteps();
});
$("#rule-text").addEventListener("input", () => { if ($("#rule-ideas").querySelector("[aria-pressed=true]")) renderIdeas(); });
document.addEventListener("langchange", () => { renderIdeas(); renderRule(); });
renderIdeas(); renderStratOptions();
$("#per").addEventListener("change", applyPeriod);
$("#bench").addEventListener("change", () => { wantBench = $("#bench").value; try { localStorage.setItem(BENCH_KEY, wantBench); } catch { } });
$("#sym").addEventListener("change", () => { wantSym = getSym(); try { localStorage.setItem("cts-sym", wantSym); } catch { } applyPeriod(); });
for (const id of ["#d-from", "#d-to"]) $(id).addEventListener("input", () => $$("#per input").forEach((x) => (x.checked = false)));
$("#reset").addEventListener("click", resetForm);
$("#to-ake").addEventListener("click", () => moveToAke());
$("#ake-diag").addEventListener("click", () => diagAke().catch((e) => toast(String((e && e.message) || e))));
document.addEventListener("click", (e) => { if (e.target.closest("[data-goto-setup]")) { showView($("#t-doc")); requestAnimationFrame(() => $("#fmp-setup").scrollIntoView({ block: "start" })); } });
$("#add-sym").addEventListener("click", () => { showView($("#t-lib")); $("#fmp-sym").focus(); });
// Fetch dividend history the run needs (the symbol and the comparison) once, before running.
const divTried = new Set();
async function ensureDivs(p) {
  if (p.div === false || !state.mcp) return;
  for (const sym of [p.sym, p.bench].filter(Boolean)) {
    if (divState(sym) !== "missing" || divTried.has(sym) || !state.series[sym]) continue;
    divTried.add(sym); $("#run-msg").textContent = `${sym} の配当の履歴を取得中…`;
    try { await loadDividends(sym); } catch (e) { console.warn("dividends", sym, e); }
  }
  $("#run-msg").textContent = "";
}
$("#cond").addEventListener("submit", async (e) => {
  e.preventDefault(); $("#run-msg").textContent = "";
  const btn = $("#run"); btn.setAttribute("aria-busy", "true"); btn.disabled = true;
  try { await ensureDivs(readParams()); } catch { }
  requestAnimationFrame(() => setTimeout(() => {
    try {
      const r = run(readParams()); if (!r) { if (state.last) $("#r-stale").hidden = false; return; }
      showResult(r); if (!$("#rt-cmp").hidden) renderCompare();
      if (matchMedia("(max-width:959px)").matches) $("#res").scrollIntoView({ behavior: "smooth", block: "start" });
    } finally { btn.removeAttribute("aria-busy"); btn.disabled = false; }
  }, 0));
});
$$('input[name="scale"]').forEach((x) => x.addEventListener("change", drawEq));
function applyCm(v) { if (v === "bo") document.documentElement.dataset.cm = "bo"; else delete document.documentElement.dataset.cm; }
$("#pl").addEventListener("change", () => { applyCm($("#pl").value); try { localStorage.setItem("cts-pl", $("#pl").value); } catch { } drawEq(); drawDd(); });
try { const v = localStorage.getItem("cts-pl"); if (v) { $("#pl").value = v; applyCm(v); } } catch { }
$("#save").addEventListener("click", () => saveExp().catch((e) => toast("保存できませんでした：" + e.message)));
$("#csv-day").addEventListener("click", () => {
  const r = state.last; if (!r) return;
  const { p, res } = r, s = state.series[p.sym], at = new Map(s.date.map((d, i) => [d, i]));
  let peak = p.cap;
  const rows = res.dates.map((d, k) => {
    const i = at.get(d), L = res.log[k], e = res.eq[k], prev = k ? res.eq[k - 1] : p.cap; peak = Math.max(peak, e);
    return [d, s.open[i], s.close[i], L.sig == null ? "" : L.sig, L.pos, L.sh.toFixed(6), L.cash.toFixed(2), e.toFixed(2), (e / prev - 1).toFixed(6), (e / peak - 1).toFixed(6), L.cost.toFixed(2), (L.div || 0).toFixed(2)].join(",");
  });
  offerFile(`daily-${p.sym}-${p.strat}-${res.dates[0]}.csv`, "date,open,close,signal,position,shares,cash,equity,daily_return,drawdown,cost,dividend\n" + rows.join("\n"), "text/csv");
});
$("#csv").addEventListener("click", () => {
  const { p, res } = state.last;
  const csv = "entry,exit,buy_price,sell_price,pnl,return_pct,holding_days\n" + res.trades.map((t) => [t.in, t.out.replace("（未決済）", " (open)"), t.pin.toFixed(4), t.pout.toFixed(4), t.pnl.toFixed(2), (t.ret * 100).toFixed(3), t.days].join(",")).join("\n");
  offerFile(`trades-${p.sym}-${p.strat}-${res.dates[0]}.csv`, csv, "text/csv");
});
$("#ex-list").addEventListener("click", async (e) => {
  const ld = e.target.closest("[data-load]"), dl = e.target.closest("[data-del]");
  if (ld) { const x = state.exps.find((y) => y.id === ld.dataset.load); if (!x) return; if (!state.series[x.p.sym]) { toast(x.p.sym + " のデータがありません"); return; } applyParams(x.p); showView($("#t-bt")); const r = run(x.p); if (r) showResult(r); }
  if (dl) { const id = dl.dataset.del; state.exps = state.exps.filter((y) => y.id !== id); renderExps(); try { await DB.deleteExp(id); toast("実験を削除しました"); } catch (er) { toast("削除を保存できませんでした：" + er.message); } }
});
$("#lib-q").addEventListener("input", renderLib);
$("#fmp-form").addEventListener("submit", (e) => addFromFmp(e));
$("#starter-go").addEventListener("click", () => addFromFmp(null, { syms: STARTER, log: $("#starter-log"), btn: $("#starter-go") }));
$("#fmp-starter").addEventListener("click", () => { $("#fmp-sym").value = STARTER.join(", "); $("#fmp-span").value = "all"; $("#fmp-sym").focus(); });
$("#lib-table").addEventListener("click", (e) => {
  const u = e.target.closest("[data-upd]"), rm = e.target.closest("[data-rm]");
  if (u && state.mcp) { u.disabled = true; refreshFromFmp(u.dataset.upd).finally(() => (u.disabled = false)); }
  if (rm) removeSym(rm.dataset.rm).catch((er) => toast("削除できませんでした：" + er.message));
});
function toggleImp(open) { $("#imp-box").hidden = !open; $("#imp-btn").setAttribute("aria-expanded", open); if (open) { $("#imp-log").textContent = ""; $("#imp-name").focus(); } else $("#imp-btn").focus(); }
$("#imp-btn").addEventListener("click", () => toggleImp($("#imp-box").hidden));
$("#imp-cancel").addEventListener("click", () => toggleImp(false));
$("#imp-box").addEventListener("keydown", (e) => { if (e.key === "Escape") toggleImp(false); });
$("#imp-box").addEventListener("submit", (e) => {
  e.preventDefault(); const b = $("#imp-go"); b.disabled = true;
  importCsv().catch((er) => ($("#imp-log").textContent = "取り込めませんでした：" + er.message)).finally(() => (b.disabled = false));
});
$("#br-btn").addEventListener("click", () => $("#br-file").click());
document.addEventListener("click", (e) => { if (e.target.closest("[data-br-fetch]")) fetchBreadth(); });
$("#br-file").addEventListener("change", async () => { const f = $("#br-file").files[0]; if (!f) return; try { const n = await importBreadth(f); toast(`ブレドスを ${n.toLocaleString()} 日分取り込みました`); } catch (e) { toast("取り込めませんでした：" + e.message); } $("#br-file").value = ""; });
$("#bk-btn").addEventListener("click", () => offerFile(`cts-lab-backup-${todayStr()}.json`, backupJson(), "application/json"));
$("#rs-btn").addEventListener("click", () => $("#rs-file").click());
$("#rs-file").addEventListener("change", async () => { const f = $("#rs-file").files[0]; if (!f) return; try { await restoreJson(f); toast("バックアップから復元しました"); } catch (e) { toast("復元できませんでした：" + e.message); } $("#rs-file").value = ""; });
// keyboard: Cmd/Ctrl+Enter runs, 1-4 switch views, "/" jumps to the FMP symbol field
addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); showView($("#t-bt")); $("#cond").requestSubmit(); return; }
  const typing = e.target.closest && e.target.closest("input,select,textarea,[contenteditable]");
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  const n = "12345".indexOf(e.key);
  if (n >= 0) { const t = $$("nav [data-view]")[n]; showView(t); t.focus(); }
  else if (e.key === "/") { e.preventDefault(); showView($("#t-lib")); $("#fmp-sym").focus(); }
});
{ let h; const ro = new ResizeObserver(() => { cancelAnimationFrame(h); h = requestAnimationFrame(() => { drawEq(); drawDd(); }); }); ro.observe($("#svg-eq").parentNode); ro.observe($("#svg-dd").parentNode); }
addEventListener("pagehide", () => { if (state.store) state.store.close().catch(() => {}).finally(killAkeWorkers); else killAkeWorkers(); if (state.idb) state.idb.close(); });

// ---------- read this result with Claude (explain / validate / improve) ----------
const reads = { cache: new Map(), mode: null, busy: false };
const r1 = (x) => (isFinite(x) ? Math.round(x * 1000) / 10 : null); // fraction -> percent with one decimal
function readKey(mode) { const r = state.last; return r ? mode + "|" + I18N.lang + "|" + JSON.stringify(r.p) : ""; }
function stressTests(r) {
  const { p, res, m } = r, en = I18N.lang === "en", rows = [], n = res.dates.length;
  const add = (kind, label, q) => { const x = run({ ...q, bench: "" }, true); if (x) rows.push({ kind, label, cagr: x.m.cagr, mdd: x.m.mdd, ntr: x.m.ntr }); };
  rows.push({ kind: "base", label: en ? "As tested" : "いまの条件", cagr: m.cagr, mdd: m.mdd, ntr: m.ntr });
  add("cost", en ? `Cost ×2 (${p.cost * 2} bps per side)` : `コスト 2 倍（片道 ${p.cost * 2} bps）`, { ...p, cost: Math.max(p.cost * 2, 10) });
  if (p.lag < 3) add("lag", en ? `Fill one day later (day ${p.lag + 1})` : `約定を 1 日遅らせる（${p.lag + 1} 日後）`, { ...p, lag: p.lag + 1 });
  if (n > 500) {
    const mid = res.dates[Math.floor(n / 2)], d0 = res.dates[0], d1 = res.dates[n - 1];
    add("half1", en ? `First half (${d0.slice(0, 4)}–${mid.slice(0, 4)})` : `前半（${d0.slice(0, 4)}〜${mid.slice(0, 4)}）`, { ...p, per: "custom", from: d0, to: mid });
    add("half2", en ? `Second half (${mid.slice(0, 4)}–${d1.slice(0, 4)})` : `後半（${mid.slice(0, 4)}〜${d1.slice(0, 4)}）`, { ...p, per: "custom", from: mid, to: d1 });
  }
  const nb = [];
  if (p.strat === "sma") nb.push([{ smaS: Math.round(p.smaS * 0.8) }, `SMA ${Math.round(p.smaS * 0.8)} / ${p.smaL}`], [{ smaS: Math.round(p.smaS * 1.2) }, `SMA ${Math.round(p.smaS * 1.2)} / ${p.smaL}`], [{ smaL: Math.round(p.smaL * 0.8) }, `SMA ${p.smaS} / ${Math.round(p.smaL * 0.8)}`], [{ smaL: Math.round(p.smaL * 1.2) }, `SMA ${p.smaS} / ${Math.round(p.smaL * 1.2)}`]);
  if (p.strat === "rsi") nb.push([{ rsiB: p.rsiB - 5 }, `RSI ${p.rsiB - 5} / ${p.rsiX}`], [{ rsiB: p.rsiB + 5 }, `RSI ${p.rsiB + 5} / ${p.rsiX}`], [{ rsiX: p.rsiX - 5 }, `RSI ${p.rsiB} / ${p.rsiX - 5}`], [{ rsiX: p.rsiX + 5 }, `RSI ${p.rsiB} / ${p.rsiX + 5}`]);
  if (/^b(50|200|250)$/.test(p.strat)) nb.push([{ brB: p.brB - 5, brX: p.brX - 5 }, `${p.brB - 5}% / ${p.brX - 5}%`], [{ brB: p.brB + 5, brX: p.brX + 5 }, `${p.brB + 5}% / ${p.brX + 5}%`]);
  for (const [d, lab] of nb) add("param", (en ? "Nearby setting: " : "近い設定：") + lab, { ...p, ...d });
  if (p.sym !== SAMPLE) for (const s of Object.keys(state.series).filter((x) => x !== SAMPLE && x !== p.sym).slice(0, 3)) add("symbol", (en ? "Same rule on " : "同じルールを ") + s + (en ? "" : " で"), { ...p, sym: s });
  return rows;
}
function readCtx(r, stress) {
  const { p, res, m, mb, bn, bh } = r;
  const mm = (x, e) => ({ cagr_pct: r1(x.cagr), max_drawdown_pct: r1(x.mdd), sharpe: isFinite(x.sharpe) ? Math.round(x.sharpe * 100) / 100 : null, final_usd: Math.round(x.fin), ...(e || {}) });
  const ya = periodReturns(res.dates, res.eq, p.cap, (d) => d.slice(0, 4)), yb = new Map(periodReturns(bh.dates, bh.eq, p.cap, (d) => d.slice(0, 4)));
  const o = p.strat.startsWith("custom:") ? ruleById(p.strat.slice(7)) : null;
  const ctx = {
    symbol: p.sym, synthetic_sample_data: p.sym === SAMPLE, strategy: title(p),
    strategy_rule_in_words: o ? (o.summary || o.text || "") : $("#strat-desc").textContent.trim(),
    period: [res.dates[0], res.dates[res.dates.length - 1]], fill: `open, ${p.lag} trading day(s) after the signal`, cost_bps_per_side: p.cost, starting_capital_usd: p.cap,
    strategy_result: mm(m, { closed_trades: m.ntr, win_rate_pct: r1(m.win), time_in_market_pct: r1(res.exposure), max_drawdown_usd_on_start: Math.round(p.cap * m.mdd) }),
    buy_and_hold_same_symbol: mm(mb, { max_drawdown_usd_on_start: Math.round(p.cap * mb.mdd) }),
    ...(bn ? { [`buy_and_hold_${bn.sym}`]: mm(bn.m) } : {}),
    yearly_return_pct: ya.map(([y, v]) => ({ year: y, strategy: r1(v), buy_and_hold: r1(yb.get(y) ?? NaN) })),
    page_notes: [...$$("#checks li")].map((li) => li.textContent),
  };
  if (stress) ctx.stress = stress.map((x) => ({ test: x.label, cagr_pct: r1(x.cagr), max_drawdown_pct: r1(x.mdd), closed_trades: x.ntr }));
  return ctx;
}
function readReset() {
  const box = $("#read"); if (!box) return;
  box.hidden = !state.last;
  if (reads.busy) return;
  const k = reads.mode && readKey(reads.mode), hit = k && reads.cache.get(k);
  $$("#read [data-read]").forEach((b) => b.setAttribute("aria-pressed", String(!!hit && b.dataset.read === reads.mode)));
  $("#read-out").innerHTML = hit ? hit : "";
}
function stressTable(rows) {
  const en = I18N.lang === "en";
  return `<div class="tbox"><table class="stress"><thead><tr><th scope="col">${en ? "Test the page ran" : "ページが試した条件"}</th><th scope="col">CAGR</th><th scope="col">${en ? "Max drawdown" : "最大下落"}</th><th scope="col">${en ? "Trades" : "取引"}</th></tr></thead><tbody>${rows.map((x) => `<tr${x.kind === "base" ? ' class="base"' : ""}><td>${esc(x.label)}</td><td class="${cls(x.cagr)}">${sgnPct(x.cagr)}</td><td>${fmtPct(x.mdd)}</td><td>${x.ntr}</td></tr>`).join("")}</tbody></table></div>`;
}
function readHtml(mode, v, rows) {
  const en = I18N.lang === "en";
  if (mode === "explain") {
    const c = (h, t, lead) => (t ? `<div${lead ? ' class="lead"' : ""}><b>${h}</b><p>${esc(t)}</p></div>` : "");
    return `<div class="rcards">${c(en ? "In one sentence" : "ひとことで言うと", v.one_line, true)}${c(en ? "Picture it like this" : "たとえるなら", v.analogy)}${c(en ? "What went well" : "よかったところ", v.good)}${c(en ? "Be careful about" : "気をつけるところ", v.watch)}${c(en ? "Try next" : "次に試すなら", v.try_next)}</div>`;
  }
  if (mode === "validate") {
    const V = { deploy: ["ok", en ? "Holds up" : "崩れにくい"], refine: ["wn", en ? "Needs work" : "手直しが要る"], abandon: ["ng", en ? "Set aside" : "見送り"] }[v.verdict];
    const S = { ok: ["ok", en ? "OK" : "問題なし"], warn: ["wn", en ? "Watch" : "注意"], ng: ["ng", en ? "Weak" : "弱い"] };
    return `<div class="rverdict"><span class="badge ${V[0]}">${V[1]}</span><p>${esc(v.headline)}</p></div>${stressTable(rows)}<ul class="rlist">${v.points.map((x) => `<li><span class="badge ${S[x.status][0]}">${S[x.status][1]}</span><span>${esc(x.text)}</span></li>`).join("")}</ul>${v.next_test ? `<p class="rnext"><b>${en ? "Next test: " : "次に試す検証："}</b>${esc(v.next_test)}</p>` : ""}`;
  }
  return `<div class="rideas">${v.ideas.map((x, i) => `<article class="ridea"><h3>${i + 1}. ${esc(x.title)}</h3>${x.why ? `<p>${esc(x.why)}</p>` : ""}<p class="rule">${esc(x.rule)}</p>${x.risk ? `<p class="mu">${en ? "Risk: " : "注意："}${esc(x.risk)}</p>` : ""}<button type="button" class="b" data-read-idea="${esc(x.rule)}">${en ? "Build this in the Strategy builder" : "この案を戦略ビルダーで組み立てる"}</button></article>`).join("")}</div>`;
}
function readWorking(mode) {
  const en = I18N.lang === "en", t0 = Date.now(), box = $("#read-working");
  const first = { explain: en ? "Reading the numbers" : "数字を読んでいます", validate: en ? "Running stress tests" : "条件を変えて試しています", improve: en ? "Looking for the weakest point" : "いちばん弱いところを探しています" }[mode];
  const stages = [[0, first], [6, en ? "Writing in plain words" : "やさしい言葉にしています"], [20, en ? "Still working, almost there" : "もう少しかかっています"]];
  working.chars = 0; box.hidden = false;
  const tick = () => {
    const s = Math.floor((Date.now() - t0) / 1000); let st = stages[0][1]; for (const [at, l] of stages) if (s >= at) st = l;
    if (working.chars > 0) st = en ? "Receiving the answer" : "答えを受け取っています";
    $("#read-stage").textContent = st + "…";
    $("#read-sub").textContent = (en ? `${s} s elapsed` : `${s} 秒経過`) + (working.chars > 0 ? (en ? ` · ${working.chars} characters` : ` · ${working.chars} 文字`) : en ? " · usually 10–30 seconds" : " · ふつう 10〜30 秒かかります");
  };
  tick(); const iv = setInterval(tick, 500);
  return () => { clearInterval(iv); box.hidden = true; };
}
async function readWith(mode) {
  if (!state.last || reads.busy) return;
  const en = I18N.lang === "en", out = $("#read-out"), key = readKey(mode);
  reads.mode = mode;
  $$("#read [data-read]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.read === mode)));
  if (reads.cache.has(key)) { out.innerHTML = reads.cache.get(key); return; }
  const r = state.last, rows = mode === "validate" ? stressTests(r) : null;
  out.innerHTML = rows ? stressTable(rows) : "";
  if (!state.sample && state.samplePromise) await state.samplePromise;
  if (!state.sample) { out.innerHTML += `<p class="rerr">${en ? "Claude cannot be called in this view. Open the page in claude.ai in a browser to use this." : "この表示では Claude を呼べません。claude.ai のブラウザ版で開くと使えます。"}</p>`; return; }
  reads.busy = true; $$("#read [data-read]").forEach((b) => (b.disabled = true));
  const stop = readWorking(mode);
  try {
    let text;
    try { text = (await state.sample(READER.prompt(mode, readCtx(r, rows), I18N.lang), { modelTier: "default", onText: ({ text: t }) => { working.chars = (t || "").length; } })).text; }
    catch (e) {
      if (e && e.code === "not_granted") throw new Error(en ? "Using Claude was not allowed." : "Claude の利用が許可されませんでした。");
      if (e && e.code === "rate_limited") throw new Error(en ? "Claude is busy. Wait a moment and press again." : "Claude が混み合っています。少し待ってからもう一度押してください。");
      throw e;
    }
    const html = readHtml(mode, READER.parse(mode, text), rows);
    reads.cache.set(key, html);
    if (state.last === r && reads.mode === mode) out.innerHTML = html;
  } catch (e) {
    console.error(e);
    if (state.last === r && reads.mode === mode) out.innerHTML = (rows ? stressTable(rows) : "") + `<p class="rerr">${en ? "Could not read the result: " : "読み取れませんでした："}${esc((e && e.message) || String(e))}</p>`;
  } finally { stop(); reads.busy = false; $$("#read [data-read]").forEach((b) => (b.disabled = false)); }
}
$("#read").addEventListener("click", (e) => {
  const b = e.target.closest("[data-read]"); if (b) { readWith(b.dataset.read); return; }
  const idea = e.target.closest("[data-read-idea]");
  if (idea) { setRecipe(null); $("#rule-text").value = idea.dataset.readIdea; showView($("#t-build")); window.scrollTo({ top: 0 }); makeRule(); }
});
document.addEventListener("langchange", readReset);

// ---------- strategy cards (one shared format: data/strategies.json, schema tml-strategy-card/1) ----------
const CARDS = { data: null, loading: null, filter: "all", open: null, live: new Map() };
function cardsLoad() {
  if (CARDS.data) return Promise.resolve(CARDS.data);
  if (!CARDS.loading) CARDS.loading = fetch("data/strategies.json").then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then((d) => { CARDS.data = (d.cards || []).filter(cardValid).map((c) => ({ ...c, origin: "official" })); $("#n-cards").textContent = CARDS.data.length + state.mycards.length; return CARDS.data; })
    .catch((e) => { CARDS.loading = null; throw e; });
  return CARDS.loading;
}
// Single-symbol cards need a rule the rule engine accepts. Allocation cards (kind "allocation") are checked by their
// own model validator; they never get a placeholder rule. Older cards have no "kind".
const isAlloc = (c) => !!c && c.kind === "allocation";
function cardValid(c) {
  if (!c || !c.id) return false;
  if (isAlloc(c)) { const e = window.ALLOC ? ALLOC.validateModel(c) : ["alloc.js missing"]; if (e.length) console.warn("card", c.id, e); return !e.length; }
  return !!c.rule && !RULES.check(c.rule).length;
}
const L = (o) => (o && typeof o === "object" ? (I18N.lang === "en" ? o.en || o.ja : o.ja || o.en) || "" : o || "");
const CSTAT = { educational: ["wn", "教育用・検証前", "Educational · Untested"], hypothesis: ["", "仮説", "Hypothesis"], backtested: ["pr", "検証済み", "Backtested"], rejected: ["ng", "見送り", "Rejected"] };
const statusBadge = (st) => { const x = CSTAT[st] || CSTAT.hypothesis; return `<span class="badge ${x[0]}">${I18N.lang === "en" ? x[2] : x[1]}</span>`; };
function cardParams(c) {
  if (isAlloc(c)) return null;
  const s = state.series[c.symbol]; if (!s) return null;
  const last = s.date[s.date.length - 1], pr = c.period || {};
  let from = pr.from || s.date[0];
  if (pr.years) { const d = new Date(last); d.setFullYear(d.getFullYear() - pr.years); from = d.toISOString().slice(0, 10); }
  if (from < s.date[0]) from = s.date[0];
  const ex = c.execution || {};
  return { sym: c.symbol, bench: "", strat: "custom:card", smaS: 50, smaL: 200, rsiN: 14, rsiB: 30, rsiX: 70, brB: 55, brX: 45, lag: ex.lag || 1, per: "custom", from, to: pr.to || last, cap: 100000, cost: ex.cost_bps ?? 5, rule: JSON.parse(JSON.stringify(c.rule)), ruleName: L(c.name) };
}
function cardNeed(c) {
  const en = I18N.lang === "en";
  if (!state.series[c.symbol]) return en ? `No ${c.symbol} prices in this browser yet. Fetch them in the Price library (or with the starter button on the Backtest tab).` : `このブラウザに ${c.symbol} の株価がまだありません。株価ライブラリ（またはバックテスト画面の取り込みボタン）で取り込んでください。`;
  if (RULES.usesBreadth(c.rule) && !state.breadth) return "breadth";
  return "";
}
function cardRun(c) {
  if (isAlloc(c) || cardNeed(c)) return null;
  const s = state.series[c.symbol], key = c.id + "|" + s.date.length + "|" + s.date[s.date.length - 1] + "|" + (state.breadth ? state.breadth.dates.length : 0);
  if (CARDS.live.has(key)) return CARDS.live.get(key);
  const p = cardParams(c); if (!p) return null;
  const q = { ...p, strat: "custom:card" };
  const res = backtest(s, q, signals(s, q)); if (!res) return null;
  const bh = backtest(s, { ...q, strat: "bh" }, signals(s, { ...q, strat: "bh" }));
  const r = { p, res, m: metrics(res.dates, res.eq, p.cap, res.trades), bh, mb: metrics(bh.dates, bh.eq, p.cap, bh.trades) };
  CARDS.live.set(key, r); return r;
}
function cardChecks(c, m, mb) {
  const en = I18N.lang === "en";
  return (c.reject_if || []).map((k) => {
    let text, pass = null, val = "";
    if (k.check === "mdd_vs_bh") { text = en ? "Max drawdown is shallower than buy-and-hold" : "最大下落が、買い持ちより浅い"; if (m) { pass = m.mdd > mb.mdd; val = `${fmtPct(m.mdd)} / ${en ? "buy-and-hold" : "買い持ち"} ${fmtPct(mb.mdd)}`; } }
    else if (k.check === "cagr_gap") { text = en ? `CAGR is no more than ${k.max_pt} points below buy-and-hold` : `CAGR が買い持ちより ${k.max_pt} ポイント以上は低くない`; if (m) { pass = (m.cagr - mb.cagr) * 100 >= -k.max_pt; val = `${sgnPct(m.cagr)} / ${en ? "buy-and-hold" : "買い持ち"} ${sgnPct(mb.cagr)}`; } }
    else if (k.check === "trades") { text = en ? `At least ${k.min} closed trades` : `決済した取引が ${k.min} 回以上ある`; if (m) { pass = m.ntr >= k.min; val = en ? `${m.ntr} trades` : `${m.ntr} 回`; } }
    else if (k.check === "trades_per_year") { text = en ? `At most ${k.max} closed trades a year on average` : `決済した取引が年平均 ${k.max} 回以下`; if (m) { const yrs = Math.max(0.1, (m.years || 1)); pass = m.ntr / yrs <= k.max; val = en ? `${(m.ntr / yrs).toFixed(1)} a year` : `年 ${(m.ntr / yrs).toFixed(1)} 回`; } }
    else if (k.check === "cagr") { text = en ? `CAGR is at least ${k.min_pct}%` : `CAGR が ${k.min_pct}% 以上`; if (m) { pass = m.cagr * 100 >= k.min_pct; val = sgnPct(m.cagr); } }
    else return null;
    return { text, pass, val };
  }).filter(Boolean);
}
function cardNums(c) {
  if (isAlloc(c)) return null; // allocation cards have no single-symbol numbers; they run in Portfolio
  const r = cardRun(c);
  if (r) return { src: "live", m: { cagr: r.m.cagr, mdd: r.m.mdd, ntr: r.m.ntr, sharpe: r.m.sharpe, exposure: r.res.exposure, years: (Date.parse(r.res.dates[r.res.dates.length - 1]) - Date.parse(r.res.dates[0])) / 864e5 / 365.25 }, mb: { cagr: r.mb.cagr, mdd: r.mb.mdd, sharpe: r.mb.sharpe }, period: [r.res.dates[0], r.res.dates[r.res.dates.length - 1]] };
  const e = c.evidence; if (!e) return null;
  return { src: "card", m: e.strategy, mb: e.buy_and_hold, period: e.period, as_of: e.as_of };
}
function renderCards() {
  const root = $("#cards-root"), en = I18N.lang === "en";
  if (!CARDS.data) { root.innerHTML = `<p class="help">${en ? "Loading strategy cards…" : "戦略カードを読み込んでいます…"}</p>`; cardsLoad().then(renderCards).catch((e) => { root.innerHTML = `<p class="err">${esc(String(e.message || e))}</p>`; }); return; }
  if (CARDS.open === "new") { root.innerHTML = mycComposer(); return; }
  const c = CARDS.open && cardById(CARDS.open);
  root.innerHTML = c ? (isAlloc(c) ? tmCardDetail(c) : cardDetail(c)) : cardList();
}
function cardList() {
  const en = I18N.lang === "en", f = CARDS.filter, og = CARDS.origin || "all";
  const all = allCards().filter((x) => (og === "all" || (og === "mine" ? isMine(x) : !isMine(x))) && (!CARDS.fav || x.favorite));
  const cnt = (st) => all.filter((x) => st === "all" || x.status === st).length;
  const ogn = (k) => allCards().filter((x) => k === "all" || (k === "mine" ? isMine(x) : !isMine(x))).length;
  const ogf = [["all", "すべて", "All"], ["official", "公式", "Official"], ["mine", "マイカード", "My cards"]].map(([k, j, e]) => `<button type="button" data-co="${k}" aria-pressed="${og === k}">${en ? e : j}<span class="n">${ogn(k)}</span></button>`).join("") + `<button type="button" data-cfav aria-pressed="${!!CARDS.fav}">★ ${en ? "Favorites" : "お気に入り"}<span class="n">${allCards().filter((x) => x.favorite).length}</span></button>`;
  const fl = [["all", "すべて", "All"], ["educational", "教育用", "Educational"], ["hypothesis", "仮説", "Hypothesis"], ["backtested", "検証済み", "Backtested"], ["rejected", "見送り", "Rejected"]].filter(([k]) => k !== "educational" || cnt(k)).map(([k, j, e]) => `<button type="button" data-cf="${k}" aria-pressed="${f === k}">${en ? e : j}<span class="n">${cnt(k)}</span></button>`).join("");
  const list = all.filter((x) => f === "all" || x.status === f);
  const tile = (c) => {
    const n = cardNums(c), lab = (j, e) => (en ? e : j);
    const nums = isAlloc(c) ? `<div class="cnone">${lab("配分を週ごとに切り替えるカードです。「ポートフォリオで検証」で、あなたの用意したデータで計算します。", "Switches the mix week by week. Use “Test in Portfolio” to compute it with data you provide.")}</div>` : n ? `<div class="cnum"><div><small>CAGR</small><b class="${cls(n.m.cagr)}">${sgnPct(n.m.cagr)}</b><small>${lab("買い持ち", "B&H")} ${sgnPct(n.mb.cagr)}</small></div><div><small>${lab("最大下落", "Max DD")}</small><b>${fmtPct(n.m.mdd)}</b><small>${lab("買い持ち", "B&H")} ${fmtPct(n.mb.mdd)}</small></div><div><small>${lab("取引", "Trades")}</small><b>${n.m.ntr ?? n.m.trades}</b><small>${n.src === "live" ? lab("あなたのデータ", "your data") : lab("カードの記録", "card record")}</small></div></div>` : `<div class="cnone">${lab("まだ数字はありません。開くと、このブラウザのデータで計算します。", "No numbers yet. Open it to compute with the data in this browser.")}</div>`;
    return `<button type="button" class="ccard${isMine(c) ? " mine" : ""}" data-card="${esc(c.id)}"><div class="ctags">${c.favorite ? `<span class="badge fav" aria-label="${en ? "Favorite" : "お気に入り"}">★</span>` : ""}${isMine(c) ? `<span class="badge my">${en ? "My card" : "マイカード"}</span>` : `<span class="badge">${en ? "Official" : "公式"}</span>`}${statusBadge(c.status)}${isAlloc(c) ? `<span class="badge">${en ? "Dynamic allocation" : "動的資産配分"}</span>${c.symbols.map((x) => `<span class="badge">${esc(x)}</span>`).join("")}` : `<span class="badge">${esc(c.symbol)}</span>`}${(c.data || []).includes("breadth") ? `<span class="badge">${en ? "Breadth" : "ブレドス"}</span>` : ""}</div><h2>${esc(L(c.name))}</h2><p>${esc(L(c.question))}</p>${nums}</button>`;
  };
  return `<div class="ch"><h1>${en ? "Strategy cards" : "戦略カード"}</h1><p>${en ? "Every strategy in the same format: the question it asks, the rule, and the test that rejects it, decided before looking at results. Open a card to compute it with the prices in this browser." : "どの戦略も同じ形で並べます。何を確かめたいか、ルール、そして結果を見る前に決めた「見送りの条件」です。開くと、このブラウザにある株価でその場で計算します。"}</p></div><div class="cacts"><button type="button" class="b p" data-myc-new>＋ ${en ? "Make a card with Claude" : "Claude と作る"}</button><button type="button" class="b" data-myc-imp>${en ? "Import cards (JSON)" : "カードを読み込む（JSON）"}</button>${state.mycards.length ? `<button type="button" class="b g" data-myc-exp>${en ? "Export my cards" : "マイカードを書き出す"}</button>` : ""}<input type="file" id="myc-file" accept=".json,application/json" hidden></div><div class="cflt" role="group" aria-label="${en ? "Filter by origin" : "種類で絞る"}">${ogf}</div><div class="cflt" role="group" aria-label="${en ? "Filter by status" : "状態で絞る"}">${fl}</div><div class="cgrid">${list.map(tile).join("") || `<p class="help">${og === "mine" && !state.mycards.length ? (en ? "No cards of your own yet. Press “Make a card with Claude”, or use “Make a card” on a saved rule in the Strategy builder." : "まだ自分のカードはありません。「Claude と作る」を押すか、戦略ビルダーで保存したルールの「カードにする」から作れます。") : en ? "No cards in this group." : "この分類のカードはありません。"}</p>`}</div>`;
}
function cardDetail(c) {
  const en = I18N.lang === "en", lab = (j, e) => (en ? e : j), need = cardNeed(c), n = cardNums(c);
  const yrs = n && n.period ? (Date.parse(n.period[1]) - Date.parse(n.period[0])) / 864e5 / 365.25 : 1;
  const chk = cardChecks(c, n && n.m.cagr != null ? { years: yrs, ...n.m, ntr: n.m.ntr ?? n.m.trades } : null, n && n.mb);
  const decided = chk.length && chk.every((x) => x.pass !== null), ok = decided && chk.every((x) => x.pass);
  const verdict = decided ? `<div class="cverdict"><span class="badge ${ok ? "ok" : "ng"}">${ok ? lab("条件を満たした", "Passed") : lab("見送りの条件に当たった", "Rejected by its test")}</span><span>${ok ? lab("先に決めた条件をすべて満たしました。次は期間や銘柄を変えて確かめます。", "It met every test set in advance. Next, try other periods and symbols.") : lab("先に決めた条件を満たせませんでした。結果を見てから条件を緩めないのがルールです。", "It failed a test set in advance. The rule is not to loosen the test after seeing the result.")}</span></div>` : "";
  const needHtml = need === "breadth" ? `<p class="cnote">${lab("このカードはブレドスを使います。", "This card uses market breadth.")} <button type="button" class="b sm" data-br-fetch>${lab("最新のブレドスを取り込む", "Fetch the latest breadth")}</button></p>` : need ? `<p class="cnote">${esc(need)}</p>` : "";
  const k = (l, v, d, c2) => `<div><div class="l">${l}</div><div class="v ${c2 || ""}">${v}</div><div class="d">${d}</div></div>`;
  const kpis = n ? `<div class="ckpi">${k("CAGR", sgnPct(n.m.cagr), `${lab("買い持ち", "Buy & hold")} ${sgnPct(n.mb.cagr)}`, cls(n.m.cagr))}${k(lab("最大下落", "Max drawdown"), fmtPct(n.m.mdd), `${lab("買い持ち", "Buy & hold")} ${fmtPct(n.mb.mdd)}`, "dn")}${k(lab("シャープレシオ", "Sharpe"), fmtNum(n.m.sharpe), `${lab("買い持ち", "Buy & hold")} ${fmtNum(n.mb.sharpe)}`)}${k(lab("決済した取引", "Closed trades"), String(n.m.ntr ?? n.m.trades), n.m.exposure != null ? `${lab("保有", "In market")} ${fmtPct(n.m.exposure, 0)}` : "")}</div><p class="cnote">${n.src === "live" ? lab(`このブラウザの株価で計算：${n.period[0]} 〜 ${n.period[1]}、翌営業日の始値で約定、片道 ${(c.execution || {}).cost_bps ?? 5} bps。配当は含みません。`, `Computed with the prices in this browser: ${n.period[0]} to ${n.period[1]}, filled at the next open, ${(c.execution || {}).cost_bps ?? 5} bps per side. Dividends not included.`) : lab(`カードに記録された作者の試算（${n.as_of} 時点、${n.period[0]} 〜 ${n.period[1]}、配当なし）。株価を取り込むと、あなたのデータで計算し直します。`, `The author's estimate stored in the card (as of ${n.as_of}, ${n.period[0]} to ${n.period[1]}, no dividends). Fetch prices to recompute with your data.`)}</p>` : "";
  return `<div class="cdet">
   <button type="button" class="b g back" data-card-back>← ${lab("戦略カードの一覧", "All strategy cards")}</button>
   <div class="cdh"><div class="ctags">${statusBadge(c.status)}<span class="badge">${esc(c.symbol)}</span>${(c.skills || []).map((x) => `<a class="badge" href="${skillUrl(x)}" target="_blank" rel="noopener" title="${lab("Claude Trading Skills のスキルの解説", "Claude Trading Skills guide for this skill")}">${esc(x)}</a>`).join("")}</div><h1>${esc(L(c.name))}</h1><p>${esc(L(c.question))}</p>${c.source ? `<p class="cnote">${lab("出典：", "Source: ")}${esc(L(c.source))}</p>` : ""}</div>
   ${mycDetailTop(c)}
   <div class="cacts"><button type="button" class="b p" data-card-bt="${esc(c.id)}">${lab("バックテストで開く", "Open in Backtest")}</button><button type="button" class="b" data-card-build="${esc(c.id)}">${lab("戦略ビルダーで手直し", "Adjust in Strategy builder")}</button><button type="button" class="b g" data-card-json="${esc(c.id)}">${lab("カードを JSON で書き出す", "Export card as JSON")}</button></div>
   <div class="cgrid2">
    <section class="cbox"><h2>${lab("ルール", "Rule")}</h2><p>${esc(L(c.rule_text))}</p><p class="cnote">${lab(`終値で判定し、${(c.execution || {}).lag || 1} 営業日後の始値で売買。片道 ${(c.execution || {}).cost_bps ?? 5} bps。`, `Signal on the close, fill at the open ${(c.execution || {}).lag || 1} trading day(s) later, ${(c.execution || {}).cost_bps ?? 5} bps per side.`)}</p></section>
    <section class="cbox"><h2>${lab("見送りの条件（先に決めておく）", "Rejection test (set in advance)")}</h2><ul class="cchk">${chk.map((x) => `<li><span class="badge ${x.pass === null ? "" : x.pass ? "ok" : "ng"}">${x.pass === null ? lab("未判定", "Not run") : x.pass ? lab("満たす", "Pass") : lab("満たさない", "Fail")}</span><span>${esc(x.text)}${x.val ? `<small>${esc(x.val)}</small>` : ""}</span></li>`).join("")}</ul><p class="cnote">${lab("1 つでも満たさなければ見送ります。", "Failing any one of these rejects the idea.")}</p>${verdict}</section>
   </div>
   <section class="cbox"><h2>${lab("結果", "Result")}</h2>${needHtml}${kpis || (need ? "" : `<p class="cnote">${lab("計算できませんでした。", "Could not compute.")}</p>`)}</section>
   <section class="cbox"><h2>${lab("気をつけること", "Pitfalls")}</h2><ul>${(L(c.pitfalls) || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul></section>
   ${c.unsupported && (L(c.unsupported) || []).length ? `<section class="cbox"><h2>${lab("このページで表せなかった部分", "Left out (not expressible here)")}</h2><ul>${L(c.unsupported).map((x) => `<li>${esc(x)}</li>`).join("")}</ul></section>` : ""}
   ${mycDetailEdit(c)}
   <details class="cbox"><summary>${lab("カードの中身（JSON）", "Card contents (JSON)")}</summary><pre class="cjson">${esc(JSON.stringify(c, null, 1))}</pre></details>
  </div>`;
}
function cardToDraft(c) {
  state.draft = { id: "draft", name: L(c.name), text: L(c.rule_text), rule: JSON.parse(JSON.stringify(c.rule)), summary: L(c.rule_text), cautions: [], unsupported: [] };
  renderStratOptions();
}
$("#cards-root").addEventListener("click", (e) => {
  const t = e.target;
  const f = t.closest("[data-cf]"); if (f) { CARDS.filter = f.dataset.cf; renderCards(); return; }
  if (mycClick(t)) return;
  const o = t.closest("[data-card]"); if (o) { CARDS.open = o.dataset.card; renderCards(); window.scrollTo({ top: 0 }); return; }
  if (t.closest("[data-card-back]")) { CARDS.open = null; if (MYC.draft && !state.mycards.some((x) => x.id === MYC.draft.id)) { /* keep the unsaved draft until replaced */ } renderCards(); return; }
  const get = (a) => cardById(t.closest(`[${a}]`).getAttribute(a));
  if (t.closest("[data-card-bt]")) {
    const c = get("data-card-bt"); if (isAlloc(c)) return;
    const p = cardParams(c);
    if (!p) { toast(cardNeed(c)); return; }
    cardToDraft(c); applyParams({ ...p, strat: "custom:draft", bench: c.symbol === "SPY" ? "" : "SPY" });
    showView($("#t-bt")); rerun(); window.scrollTo({ top: 0 }); return;
  }
  if (t.closest("[data-card-build]")) { const c = get("data-card-build"); if (isAlloc(c)) return; cardToDraft(c); setRecipe(null); $("#rule-text").value = L(c.rule_text); $("#strat").value = "custom:draft"; updateStratUI(); showView($("#t-build")); window.scrollTo({ top: 0 }); return; }
  if (t.closest("[data-card-json]")) { const c = get("data-card-json"); offerFile(`strategy-card-${c.id}.json`, JSON.stringify({ schema: "tml-strategy-card/1", cards: [c] }, null, 1), "application/json"); }
});
document.addEventListener("langchange", () => { if (!$("#v-cards").hidden) renderCards(); });
cardsLoad().catch(() => {});

// ---------- portfolio: fixed weights, rebalancing, dividends ----------
const PF_KEY = "cts-pf";
const PF = { divErr: {}, cfg: (() => { try { const v = JSON.parse(localStorage.getItem(PF_KEY)); if (v && Array.isArray(v.legs)) return v; } catch { } return { legs: [{ sym: "SCHD", w: 80 }, { sym: "QLD", w: 20 }], rebal: "quarter", reinvest: true, bench: "SPY", cap: 100000, cost: 5, from: "", to: "" }; })(), last: null, busy: false };
const pfSave = () => { try { localStorage.setItem(PF_KEY, JSON.stringify(PF.cfg)); } catch { } };
// Value the portfolio at each close. Each holding is a sleeve. Dividends are paid on the ex-date (per share, split-adjusted)
// and either bought back into the same fund at that close or paid out of the portfolio. With a timing rule, a sleeve
// whose rule says "out" sits in cash (at the cash rate) until the rule says "in" again; the switch trades at the close
// lag days after the signal. Rebalancing trades at the last close of each period; a sleeve that is out gets its target in cash.
function pfRule(cfg) {
  const src = cfg.timing && cfg.timing.src;
  if (!src) return null;
  if (src.startsWith("card:")) { const c = CARDS.data && CARDS.data.find((x) => x.id === src.slice(5) && !isAlloc(x)); return c ? { rule: c.rule, name: L(c.name) } : null; }
  if (src.startsWith("rule:")) { const o = state.rules.find((x) => x.id === src); return o ? { rule: o.rule, name: o.name } : null; }
  return null;
}
function pfBacktest(cfg, noTiming) {
  const legs = cfg.legs.filter((l) => l.sym && l.w > 0), tot = legs.reduce((a, l) => a + l.w, 0);
  const S = legs.map((l) => state.series[l.sym]);
  if (!legs.length || S.some((s) => !s)) return null;
  const idx = S.map((s) => new Map(s.date.map((d, i) => [d, i])));
  let from = S.reduce((a, s) => (s.date[0] > a ? s.date[0] : a), cfg.from || "0000"), to = cfg.to || "9999";
  const dates = S[0].date.filter((d) => d >= from && d <= to && idx.every((m) => m.has(d)));
  if (dates.length < 30) return null;
  const W = legs.map((l) => l.w / tot), cost = (cfg.cost || 0) / 10000, n = dates.length;
  const px = (k, d) => S[k].close[idx[k].get(d)];
  const divs = legs.map((l) => (divState(l.sym) === "ok" ? state.divs[l.sym].divs : []));
  const dp = legs.map(() => 0);
  for (let k = 0; k < legs.length; k++) while (dp[k] < divs[k].length && divs[k][dp[k]][0] <= dates[0]) dp[k]++;
  // timing: want[k](d) -> true (hold) / false (cash)
  const tm = noTiming ? null : pfRule(cfg), lag = Math.max(0, (cfg.timing && cfg.timing.lag) ?? 1);
  const want = legs.map((l) => {
    if (!tm) return () => true;
    const ss = state.series[(cfg.timing.sigSym || "") || l.sym]; if (!ss) return () => true;
    const sig = RULES.signals(ss, tm.rule, state.breadth, lag, "close"), at = new Map(ss.date.map((d, i) => [d, i]));
    let lastIdx = -1;
    return (d) => { let j = at.get(d); if (j == null) { j = lastIdx; } else lastIdx = j; j -= lag; return j >= 0 && sig[j] === 1; };
  });
  const daily = Math.pow(1 + (cfg.cashRate || 0) / 100, 1 / 252) - 1;
  let sh = legs.map(() => 0), cash = legs.map((l, k) => cfg.cap * W[k]), inn = legs.map(() => false);
  let paid = 0, costs = 0, trades = 0, switches = 0;
  const days = legs.map(() => 0), eq = new Array(n), paidCum = new Array(n), byYear = {}, events = [];
  const key = (d) => (cfg.rebal === "month" ? d.slice(0, 7) : cfg.rebal === "quarter" ? d.slice(0, 4) + "Q" + Math.floor((+d.slice(5, 7) - 1) / 3) : cfg.rebal === "year" ? d.slice(0, 4) : null);
  for (let i = 0; i < n; i++) {
    const d = dates[i], y = d.slice(0, 4);
    for (let k = 0; k < legs.length; k++) {
      if (i) cash[k] *= 1 + daily;
      while (dp[k] < divs[k].length && divs[k][dp[k]][0] <= d) {
        if (inn[k] && sh[k] > 0) {
          const c = sh[k] * divs[k][dp[k]][1];
          (byYear[y] ||= {})[legs[k].sym] = ((byYear[y] || {})[legs[k].sym] || 0) + c;
          events.push({ d, sym: legs[k].sym, ps: divs[k][dp[k]][1], cash: c });
          if (cfg.reinvest) sh[k] += c / px(k, d); else paid += c;
        }
        dp[k]++;
      }
      const w = want[k](d);
      if (w !== inn[k]) {
        if (w) { const spend = cash[k] / (1 + cost); costs += cash[k] - spend; sh[k] = spend / px(k, d); cash[k] = 0; }
        else { const g = sh[k] * px(k, d), c = g * cost; costs += c; cash[k] += g - c; sh[k] = 0; }
        if (i) switches++; inn[k] = w;
      }
      if (inn[k]) days[k]++;
    }
    let v = 0; for (let k = 0; k < legs.length; k++) v += sh[k] * px(k, d) + cash[k];
    if (cfg.rebal !== "none" && i < n - 1 && key(d) !== key(dates[i + 1])) {
      // The value after costs sets the targets, and the costs depend on the trades to reach them: iterate to the fixed point.
      const turnAt = (tv) => { let t = 0; for (let k = 0; k < legs.length; k++) if (inn[k]) t += Math.abs(tv * W[k] - sh[k] * px(k, d)); return t; };
      let tv = v; for (let it = 0; it < 30; it++) { const nv = v - turnAt(tv) * cost; if (Math.abs(nv - tv) < 1e-9) { tv = nv; break; } tv = nv; }
      const turn = turnAt(tv), c = v - tv; v = tv; costs += c; if (turn > 1e-6) trades++;
      for (let k = 0; k < legs.length; k++) { if (inn[k]) { sh[k] = (v * W[k]) / px(k, d); cash[k] = 0; } else { sh[k] = 0; cash[k] = v * W[k]; } }
    }
    eq[i] = v; paidCum[i] = paid;
  }
  const firsts = legs.map((l, k) => ({ sym: l.sym, first: S[k].date[0] })), late = firsts.reduce((a, x) => (x.first > a.first ? x : a), firsts[0]);
  return { legs, W, dates, eq, paidCum, byYear, events, paid, costs, trades: trades + 1, switches, firsts, late, timing: tm ? tm.name : null, exposure: days.map((x) => x / n) };
}
function pfRun() {
  const c = PF.cfg, r = pfBacktest(c); if (!r) return null;
  const m = metrics(r.dates, r.eq, c.cap, [], true);
  let bn = null;
  if (c.bench && state.series[c.bench]) { const b = pfBacktest({ ...c, legs: [{ sym: c.bench, w: 100 }], rebal: "none", reinvest: true, timing: { src: "" }, from: r.dates[0], to: r.dates[r.dates.length - 1] }, true); if (b) { const at = new Map(b.dates.map((d, i) => [d, b.eq[i]])); let last = c.cap; const eq = r.dates.map((d) => (at.has(d) ? (last = at.get(d)) : last)); bn = { sym: c.bench, eq, m: metrics(r.dates, eq, c.cap, [], true), divs: divState(c.bench) }; } }
  let base = null;
  if (r.timing) { const b = pfBacktest(c, true); if (b) base = { eq: b.eq, m: metrics(b.dates, b.eq, c.cap, [], true) }; }
  // Taking dividends as cash moves them out of the value; for a fair comparison also measure value + dividends paid.
  const mt = c.reinvest ? null : metrics(r.dates, r.eq.map((v, i) => v + r.paidCum[i]), c.cap, [], true);
  return { cfg: JSON.parse(JSON.stringify(c)), r, m, mt, bn, base };
}
function pfSymOpts(cur) {
  const syms = Object.keys(state.series).filter((x) => x !== SAMPLE).sort();
  if (cur && !syms.includes(cur)) syms.unshift(cur);
  return syms.map((x) => `<option value="${esc(x)}"${x === cur ? " selected" : ""}>${esc(x)}${state.series[x] ? "" : " ⚠"}</option>`).join("");
}
function renderPf() {
  const root = $("#pf-root"); if (!root) return;
  if (PF.mode === "tm") { tmRenderPf(root); return; }
  const en = I18N.lang === "en", lab = (j, e) => (en ? e : j), c = PF.cfg;
  const tot = c.legs.reduce((a, l) => a + (+l.w || 0), 0);
  const missing = c.legs.map((l) => l.sym).filter((x) => x && !state.series[x]);
  const noDiv = c.legs.map((l) => l.sym).filter((x) => x && state.series[x] && !state.divs[x]);
  if (!c.timing) c.timing = { src: "", sigSym: "", lag: 1 };
  const tsrc = c.timing.src || "", tmr = pfRule(c), tmNeedsBr = !!(tmr && RULES.usesBreadth(tmr.rule) && !state.breadth);
  if (!CARDS.data) cardsLoad().then(() => { if (!$("#v-pf").hidden) renderPf(); }).catch(() => {});
  const seg = (name, val, opts) => `<div class="seg" role="radiogroup">${opts.map(([v, t]) => `<label><input type="radio" name="${name}" value="${v}"${String(val) === v ? " checked" : ""}><span>${t}</span></label>`).join("")}</div>`;
  const legsHtml = c.legs.map((l, i) => `<div class="pfleg"><input class="in" data-pf-sym="${i}" value="${esc(l.sym)}" aria-label="${lab("銘柄", "Symbol")} ${i + 1}" maxlength="12" autocapitalize="characters" list="pf-syms"><input class="in" type="number" min="0" max="100" step="1" data-pf-w="${i}" value="${l.w}" aria-label="${lab("比率", "Weight")} ${i + 1}" inputmode="numeric"><span class="pfpct">%</span><button type="button" class="b g" data-pf-del="${i}" aria-label="${lab("この銘柄を外す", "Remove")}"${c.legs.length < 2 ? " disabled" : ""}>×</button></div>`).join("");
  root.innerHTML = `<div class="work">
  <aside class="panel cond"><div class="ph"><span>${lab("ポートフォリオの条件", "Portfolio settings")}</span></div><div class="pb pfform">
   <datalist id="pf-syms">${pfSymOpts("")}</datalist>
   <div class="fld"><span class="lb">${lab("銘柄と比率", "Holdings and weights")}</span>${legsHtml}
    <div class="pfrow"><button type="button" class="b" data-pf-add${c.legs.length >= 8 ? " disabled" : ""}>${lab("＋ 銘柄を足す", "+ Add a holding")}</button><span class="pftot ${tot === 100 ? "" : "dn"}">${lab("合計", "Total")} ${tot}%</span></div>
    ${tot !== 100 ? `<p class="help dn">${lab("合計を 100% にしてください。", "Make the total 100%.")}</p>` : ""}
    ${missing.length ? `<div class="pfneed"><p>${lab(`${missing.join("・")} の株価がまだありません。`, `No prices yet for ${missing.join(", ")}.`)}</p><button type="button" class="b sm" data-pf-fetch="${esc(missing.join(","))}">${lab(`${missing.join("・")} を FMP から取り込む`, `Fetch ${missing.join(", ")} from FMP`)}</button></div>` : ""}
    ${noDiv.length ? `<div class="pfneed"><p>${lab(`${noDiv.join("・")} の配当の履歴をまだ取り込んでいません。計算するときに自動で取り込みます。`, `Dividend history for ${noDiv.join(", ")} is not loaded yet; it is fetched when you run.`)}</p><button type="button" class="b sm" data-pf-divs="${esc(noDiv.join(","))}">${lab("配当の履歴を取り込む", "Fetch dividend history")}</button></div>` : ""}
    ${c.legs.some((l) => state.divs[l.sym]) ? `<p class="help">${lab("配当の履歴：", "Dividend history: ")}${c.legs.filter((l) => state.divs[l.sym]).map((l) => { const n = state.divs[l.sym].divs.length; return `${esc(l.sym)} ${n ? lab(`${n} 回`, `${n} payments`) : lab("記録なし", "none on record")}`; }).join(lab("・", ", "))}</p>` : ""}
    ${Object.keys(PF.divErr).length ? `<p class="help dn">${lab("配当の履歴を取れませんでした：", "Could not fetch dividend history: ")}${Object.entries(PF.divErr).map(([k, v]) => `${esc(k)}（${esc(v)}）`).join(" ")}</p>` : ""}
    <p class="help" id="pf-log" aria-live="polite"></p></div>
   <fieldset class="fld"><legend>${lab("リバランス", "Rebalance")}</legend>${seg("pf-rebal", c.rebal, [["none", lab("しない", "Never")], ["month", lab("毎月", "Monthly")], ["quarter", lab("四半期", "Quarterly")], ["year", lab("毎年", "Yearly")]])}<p class="help">${lab("期間の最終営業日の終値で、決めた比率に戻します。", "At the last close of each period, trade back to the target weights.")}</p></fieldset>
   <fieldset class="fld"><legend>${lab("配当", "Dividends")}</legend>${seg("pf-reinv", c.reinvest ? "1" : "0", [["1", lab("再投資する", "Reinvest")], ["0", lab("受け取る", "Take as cash")]])}<p class="help">${lab("「受け取る」は、配当をポートフォリオの外に出します。評価額には含めず、受け取った額として集計します。", "“Take as cash” moves dividends out of the portfolio: they are counted as income, not in the value.")}</p></fieldset>
   <fieldset class="fld"><legend>${lab("タイミングの戦略（任意）", "Timing rule (optional)")}</legend>
    <select id="pf-tm" class="in"><option value="">${lab("なし（いつも保有）", "None (always invested)")}</option>${(CARDS.data || []).some((x) => !isAlloc(x)) ? `<optgroup label="${lab("戦略カード", "Strategy cards")}">${CARDS.data.filter((x) => !isAlloc(x)).map((x) => `<option value="card:${esc(x.id)}"${tsrc === "card:" + x.id ? " selected" : ""}>${esc(L(x.name))}</option>`).join("")}</optgroup>` : ""}${state.rules.length ? `<optgroup label="${lab("保存したルール", "Saved rules")}">${state.rules.map((x) => `<option value="${esc(x.id)}"${tsrc === x.id ? " selected" : ""}>${esc(x.name)}</option>`).join("")}</optgroup>` : ""}</select>
    ${tsrc ? `<div class="row2"><div class="fld"><label for="pf-sig">${lab("信号に使う銘柄", "Signal from")}</label><select id="pf-sig" class="in m"><option value="">${lab("各銘柄それぞれ", "Each holding itself")}</option>${pfSymOpts(c.timing.sigSym || "")}</select></div><div class="fld"><label for="pf-cash">${lab("現金の金利（年 %）", "Cash yield (% a year)")}</label><input id="pf-cash" type="number" min="0" max="20" step="0.1" value="${c.cashRate || 0}" inputmode="decimal"></div></div>
    <p class="help">${lab("条件を外れた銘柄の分だけ現金にし、条件に戻ったら買い戻します。終値で判定し、翌営業日の終値で売買します。", "A holding whose rule says out moves to cash and is bought back when the rule says in. Signals on the close, trades at the next close.")}</p>
    ${tmNeedsBr ? `<div class="pfneed"><p>${lab("この戦略はブレドスを使います。", "This rule uses market breadth.")}</p><button type="button" class="b sm" data-br-fetch>${lab("最新のブレドスを取り込む", "Fetch the latest breadth")}</button></div>` : ""}` : ""}
   </fieldset>
   <div class="fld"><label for="pf-bench">${lab("比べる銘柄（配当再投資）", "Compare with (dividends reinvested)")}</label><select id="pf-bench" class="in m"><option value="">${lab("なし", "None")}</option>${pfSymOpts(c.bench)}</select></div>
   <div class="row2"><div class="fld"><label for="pf-from">${lab("開始日", "Start")}</label><input id="pf-from" type="date" value="${esc(c.from || "")}"></div><div class="fld"><label for="pf-to">${lab("終了日", "End")}</label><input id="pf-to" type="date" value="${esc(c.to || "")}"></div></div>
   <p class="help" style="margin-top:-8px">${lab("空欄なら、すべての銘柄がそろう最初の日から最新日まで。30 営業日以上が必要です。", "Leave empty to use every day where all holdings have prices. At least 30 trading days are needed.")}${(() => { const f = c.legs.filter((l) => state.series[l.sym]).map((l) => ({ sym: l.sym, first: state.series[l.sym].date[0] })); if (f.length < 2) return ""; const late = f.reduce((a, x) => (x.first > a.first ? x : a)); return " " + lab(`データの始まり：${f.map((x) => `${esc(x.sym)} ${x.first}`).join("・")}。${esc(late.sym)} より前の日は指定できません。`, `Data starts: ${f.map((x) => `${esc(x.sym)} ${x.first}`).join(", ")}. Dates before ${esc(late.sym)}'s start are not available.`); })()}</p>
   <div class="row2"><div class="fld"><label for="pf-cap">${lab("初期資金（USD）", "Starting capital (USD)")}</label><input id="pf-cap" type="number" min="100" step="100" value="${c.cap}" inputmode="numeric"></div><div class="fld"><label for="pf-cost">${lab("片道コスト（bps）", "Cost per side (bps)")}</label><input id="pf-cost" type="number" min="0" max="500" step="0.5" value="${c.cost}" inputmode="decimal"></div></div>
   <p class="err" id="pf-msg" role="alert"></p>
   <button type="button" class="b p wide" id="pf-run"${tot !== 100 || missing.length || tmNeedsBr ? " disabled" : ""}>${lab("ポートフォリオを計算", "Run the portfolio")}</button>
  </div></aside>
  <section class="panel" id="pf-res"><div class="rh"><h1>${lab("結果", "Result")}</h1><span class="meta n">${lab("条件を決めて計算すると、ここに結果が出ます。", "Set the portfolio and run it to see the result here.")}</span></div></section>
 </div>`;
  if (PF.last && JSON.stringify(PF.last.cfg) === JSON.stringify(c)) pfShow(PF.last);
}
function pfShow(x) {
  const en = I18N.lang === "en", lab = (j, e) => (en ? e : j), { r, m, mt, bn, cfg, base } = x, el = $("#pf-res");
  const name = r.legs.map((l, k) => `${l.sym} ${Math.round(r.W[k] * 100)}%`).join(" + ");
  const years = Object.keys(r.byYear).sort(), syms = r.legs.map((l) => l.sym);
  const lastYear = r.dates[r.dates.length - 1].slice(0, 4), divTot = r.events.reduce((a, e) => a + e.cash, 0);
  const d12 = addYears(r.dates[r.dates.length - 1], -1), ttm = r.events.filter((e) => e.d > d12).reduce((a, e) => a + e.cash, 0);
  const vEnd = r.eq[r.eq.length - 1];
  const k = (l, v, c, d) => `<div class="kpi"><div class="l">${l}</div><div class="v ${c || ""}">${v}</div><div class="d">${d || ""}</div></div>`;
  const vs = (a, b, f) => (bn ? `${esc(bn.sym)} ${f(b)}` : "");
  const cols = ["var(--pr)", "#E08A2B", "#2E9C6A", "#9B59B6", "#C0392B", "#1ABC9C", "#7F8C8D", "#D4AC0D"];
  const ymax = Math.max(1, ...years.map((y) => syms.reduce((a, s) => a + (r.byYear[y][s] || 0), 0)));
  const yr = periodReturns(r.dates, r.eq, cfg.cap, (d) => d.slice(0, 4)), ym = new Map(yr);
  const yStart = (y) => { const i = r.dates.findIndex((d) => d.slice(0, 4) === y); return i > 0 ? r.eq[i - 1] : cfg.cap; };
  const bars = years.map((y) => { const tot = syms.reduce((a, s) => a + (r.byYear[y][s] || 0), 0); return `<div class="pfbar"><span class="pfy">${y}${y === lastYear || y === r.dates[0].slice(0, 4) ? `<small>${lab("一部", "part")}</small>` : ""}</span><div class="pftrack" title="${fmtUsd(tot)}">${syms.map((s, j) => (r.byYear[y][s] ? `<i style="width:${(r.byYear[y][s] / ymax) * 100}%;background:${cols[j % cols.length]}"></i>` : "")).join("")}</div><span class="pfamt">${fmtUsd(tot)}</span></div>`; }).join("");
  el.innerHTML = `<div class="rh"><h1 data-noi18n>${esc(name)}</h1><span class="meta n">${r.dates[0]} 〜 ${r.dates[r.dates.length - 1]} · ${lab({ none: "リバランスなし", month: "毎月リバランス", quarter: "四半期ごとにリバランス", year: "毎年リバランス" }[cfg.rebal], { none: "no rebalancing", month: "monthly rebalancing", quarter: "quarterly rebalancing", year: "yearly rebalancing" }[cfg.rebal])} · ${cfg.reinvest ? lab("配当は再投資", "dividends reinvested") : lab("配当は受け取り", "dividends taken as cash")}${r.timing ? ` · ${lab("戦略：", "rule: ")}${esc(r.timing)}${lab("（", " (")}${cfg.timing.sigSym ? lab(`${esc(cfg.timing.sigSym)} の信号で`, `signal from ${esc(cfg.timing.sigSym)}`) : lab("各銘柄に", "on each holding")}${lab("）", ")")}` : ""} · ${lab("片道", "")} ${cfg.cost} bps${en ? " per side" : ""}</span></div>
   <div class="kpis">${k(lab("最終評価額", "Final value"), fmtUsd(vEnd), "", bn ? vs(0, bn.eq[bn.eq.length - 1], fmtUsd) : "")}${(() => { const sp = shortPeriod(r.dates), f = sp ? "total" : "cagr"; return k(sp ? lab("期間のリターン", "Period return") : "CAGR", sgnPct(m[f]), cls(m[f]), [base ? `${lab("戦略なし", "Without rule")} ${sgnPct(base.m[f])}` : "", bn ? `${esc(bn.sym)} ${sgnPct(bn.m[f])} · ${lab("差", "diff")} <span class="${cls(m[f] - bn.m[f])}">${sgnPt(m[f] - bn.m[f])}</span>` : "", sp ? `CAGR ${sgnPct(m.cagr)}${lab("（1 年未満は年率にすると大きく振れます）", " (annualizing under one year swings widely)")}` : ""].filter(Boolean).join("<br>")); })()}${k(lab("最大ドローダウン", "Max drawdown"), fmtPct(m.mdd), "dn", [base ? `${lab("戦略なし", "Without rule")} ${fmtPct(base.m.mdd)}` : "", bn ? `${esc(bn.sym)} ${fmtPct(bn.m.mdd)}` : ""].filter(Boolean).join("<br>"))}${k(lab("シャープレシオ", "Sharpe ratio"), fmtNum(m.sharpe), "", [base ? `${lab("戦略なし", "Without rule")} ${fmtNum(base.m.sharpe)}` : "", bn ? `${esc(bn.sym)} ${fmtNum(bn.m.sharpe)}` : ""].filter(Boolean).join("<br>"))}${mt ? k(lab("配当込みの成果", "Total return incl. dividends"), sgnPct(shortPeriod(r.dates) ? mt.total : mt.cagr), cls(mt.total), `${shortPeriod(r.dates) ? lab("期間のリターン", "period return") : lab("年率（CAGR）", "a year (CAGR)")} · ${lab("評価額＋受け取った配当", "value + dividends paid")} ${fmtUsd(vEnd + r.paid)}` + (bn ? `<br>${esc(bn.sym)} ${sgnPct(shortPeriod(r.dates) ? bn.m.total : bn.m.cagr)}` : "")) : ""}${k(lab("受け取った配当の合計", "Total dividends"), fmtUsd(divTot), "", cfg.reinvest ? lab("すべて再投資", "all reinvested") : lab("ポートフォリオの外に受け取り", "paid out of the portfolio"))}${k(lab("直近 1 年の配当", "Dividends, last 12 months"), fmtUsd(ttm), "", `${lab("評価額に対して", "of current value")} ${fmtPct(ttm / vEnd, 2)} · ${lab("初期資金に対して", "of starting capital")} ${fmtPct(ttm / cfg.cap, 2)}`)}</div>
   ${(() => { const want = cfg.from || "", got = r.dates[0]; if (!(want && got > want) && !(!want && r.firsts.some((f) => f.first < r.late.first))) return ""; const lim = r.firsts.filter((f) => f.first > (want || "0000")).sort((a, b) => (a.first < b.first ? 1 : -1)); return `<p class="sample-note pfsec">${want ? lab(`開始日に ${want} を指定しましたが、${lim.map((f) => `${esc(f.sym)} のデータは ${f.first} から`).join("、")}しかないため、すべての銘柄がそろう ${got} から計算しています。`, `You set the start to ${want}, but ${lim.map((f) => `${esc(f.sym)} has data only from ${f.first}`).join(", ")}, so the run starts on ${got}, the first day every holding has prices.`) : lab(`${esc(r.late.sym)} のデータが ${r.late.first} からなので、すべての銘柄がそろう ${got} から計算しています。`, `${esc(r.late.sym)} has data only from ${r.late.first}, so the run starts on ${got}, the first day every holding has prices.`)}</p>`; })()}
   <div class="pfsec pfuse"><button type="button" class="b" data-pf-asym>${lab("このポートフォリオをバックテストの銘柄にする", "Use this portfolio as a symbol in Backtest")}</button><span class="help">${lab("配当を再投資した値動きを 1 本の銘柄にして、移動平均クロスや言葉で作ったルールなど、どの戦略でも試せるようにします。", "Turns the portfolio's dividends-reinvested value into one symbol, so any strategy (moving-average cross, rules from words, cards) can be tested on it.")}</span></div>
   ${r.timing ? `<p class="help pfsec">${lab("保有していた期間の割合：", "Time invested: ")}${r.legs.map((l, j) => `${esc(l.sym)} ${fmtPct(r.exposure[j], 0)}`).join(" · ")} · ${lab(`現金との切り替え ${r.switches} 回`, `${r.switches} switches to or from cash`)}${cfg.cashRate ? lab(` · 現金の金利 年 ${cfg.cashRate}%`, ` · cash yield ${cfg.cashRate}% a year`) : lab(" · 現金の金利は 0%", " · cash earns 0%")}</p>` : ""}
   ${r.legs.some((l) => divState(l.sym) === "adj") ? `<p class="help pfsec">${lab(`${r.legs.filter((l) => divState(l.sym) === "adj").map((l) => esc(l.sym)).join("・")} は配当調整済みの価格なので、配当は値動きに含まれています。配当を二重に足さず、受け取った額にも数えていません${cfg.reinvest ? "" : "（「受け取る」でも再投資と同じ扱いになります）"}。`, `${r.legs.filter((l) => divState(l.sym) === "adj").map((l) => esc(l.sym)).join(", ")}: dividend-adjusted prices already include dividends, so none are added or counted as received${cfg.reinvest ? "" : " (“take as cash” acts like reinvesting for these)"}.`)}</p>` : ""}
   ${(x.noDiv || []).length ? `<p class="sample-note">${lab(`${x.noDiv.join("・")} は配当の履歴を取り込めていないため、配当ゼロとして計算しています。`, `${x.noDiv.join(", ")}: dividend history not loaded, computed as paying no dividends.`)}</p>` : ""}
   ${syms.some((s) => state.divs[s] && !state.divs[s].divs.length) ? `<p class="help pfsec">${lab(`${syms.filter((s) => state.divs[s] && !state.divs[s].divs.length).join("・")} は配当の記録がない銘柄として計算しています（取得済み）。`, `${syms.filter((s) => state.divs[s] && !state.divs[s].divs.length).join(", ")}: dividend history fetched, no payments on record.`)}</p>` : ""}
   <div class="pfsec"><h2>${lab("資産推移", "Value over time")}</h2><div class="readout" id="pf-ro"></div><div class="chart"><svg id="pf-svg" tabindex="0" role="img" aria-label="${lab("資産推移のグラフ", "Value chart")}"></svg></div></div>
   <div class="pfsec"><h2>${lab("ドローダウン", "Drawdown")}</h2><div class="readout" id="pf-ro2"></div><div class="chart"><svg id="pf-svg2" tabindex="0" role="img" aria-label="${lab("ドローダウンのグラフ", "Drawdown chart")}"></svg></div></div>
   <div class="pfsec"><h2>${lab("配当の推移（年ごとに受け取った額）", "Dividends received per year")}</h2><div class="cbar">${syms.map((s, j) => `<span class="key"><i style="background:${cols[j % cols.length]}"></i>${esc(s)}</span>`).join("")}</div>${bars ? `<div class="pfbars">${bars}</div>` : `<p class="help">${lab("この期間に配当はありませんでした。", "No dividends in this period.")}</p>`}<p class="help">${cfg.reinvest ? lab("再投資すると口数が増えるので、配当も年々増えやすくなります。", "Reinvesting adds shares, so the dividends tend to grow year by year.") : lab("受け取りの場合、口数はリバランス以外では増えません。", "Taking cash keeps the share count unchanged except when rebalancing.")}</p></div>
   <div class="pfsec"><h2>${lab("年別", "By year")}</h2><div class="tbox"><table class="yr"><thead><tr><th scope="col">${lab("年", "Year")}</th><th scope="col">${lab("リターン", "Return")}</th><th scope="col">${lab("配当", "Dividends")}</th><th scope="col">${lab("期初の評価額に対する配当", "Dividends / start value")}</th></tr></thead><tbody>${[...new Set([...yr.map(([y]) => y)])].reverse().map((y) => { const dv = syms.reduce((a, s) => a + ((r.byYear[y] || {})[s] || 0), 0); return `<tr><td class="m">${y}</td><td class="${cls(ym.get(y))}">${sgnPct(ym.get(y))}</td><td>${fmtUsd(dv)}</td><td>${fmtPct(dv / yStart(y), 2)}</td></tr>`; }).join("")}</tbody></table></div></div>
   <p class="help pfsec">${lab(`リバランス ${r.trades - 1} 回、売買コストの合計 ${fmtUsd(r.costs)}。株価は分割調整済みの終値、配当は権利落ち日に 1 株あたりの額で計算しています。税金は含めていません。`, `${r.trades - 1} rebalances, ${fmtUsd(r.costs)} in trading costs. Prices are split-adjusted closes; dividends are paid per share on the ex-date. Taxes are not included.`)}</p>`;
  const money = (v) => (v >= 1e6 ? "$" + (v / 1e6).toFixed(2) + "M" : "$" + (v / 1000).toFixed(v < 1e4 ? 1 : 0) + "k");
  const series = [...(bn ? [{ name: bn.sym, v: bn.eq, color: "var(--ink)", dash: true }] : []), ...(base ? [{ name: lab("戦略なし", "Without rule"), v: base.eq, color: "var(--fnt)" }] : []), { name: lab("ポートフォリオ", "Portfolio"), v: r.eq, color: "var(--pr)" }];
  const dd = (eq) => { let pk = -Infinity; return eq.map((v) => { pk = Math.max(pk, v); return v / pk - 1; }); };
  requestAnimationFrame(() => {
    if (!$("#pf-svg")) return;
    state.cursor = null;
    svgChart($("#pf-svg"), $("#pf-ro"), r.dates, series, { log: false, fmt: money });
    svgChart($("#pf-svg2"), $("#pf-ro2"), r.dates, series.map((s) => ({ ...s, v: dd(s.v) })), { zeroTop: true, fmt: (v) => fmtPct(v, 1) });
  });
}
function pfRead() {
  if (PF.mode === "tm") return; // the TM-001 form has its own fields (tmRead); never touch the manual settings from it
  const c = PF.cfg;
  $$("[data-pf-sym]").forEach((i) => (c.legs[+i.dataset.pfSym].sym = i.value.trim().toUpperCase()));
  $$("[data-pf-w]").forEach((i) => (c.legs[+i.dataset.pfW].w = Math.max(0, Math.min(100, parseFloat(i.value) || 0))));
  const g = (n) => ($(`input[name=${n}]:checked`) || {}).value;
  c.rebal = g("pf-rebal") || c.rebal; c.reinvest = g("pf-reinv") !== "0";
  c.bench = $("#pf-bench") ? $("#pf-bench").value : c.bench;
  c.from = $("#pf-from") ? $("#pf-from").value : ""; c.to = $("#pf-to") ? $("#pf-to").value : "";
  if (!c.timing) c.timing = { src: "", sigSym: "", lag: 1 };
  if ($("#pf-tm")) c.timing.src = $("#pf-tm").value;
  if ($("#pf-sig")) c.timing.sigSym = $("#pf-sig").value;
  if ($("#pf-cash")) c.cashRate = Math.max(0, parseFloat($("#pf-cash").value) || 0);
  c.cap = parseFloat($("#pf-cap").value) || 100000; c.cost = Math.max(0, parseFloat($("#pf-cost").value) || 0);
  pfSave();
}
async function pfFetch(syms, onlyDivs) {
  const en = I18N.lang === "en", log = $("#pf-log");
  if (!state.mcp) { log.textContent = en ? "The FMP connector is not available here. See “Setting up FMP” in Data & methods." : "このページでは FMP コネクタが使えません。「データと検証」の「FMP の準備」を見てください。"; return; }
  $$("[data-pf-fetch],[data-pf-divs]").forEach((b) => (b.disabled = true));
  try {
    if (onlyDivs) { for (const s of syms) { log.textContent = (en ? `Fetching dividends for ${s}…` : `${s} の配当の履歴を取得中…`); try { await loadDividends(s); delete PF.divErr[s]; } catch (e) { PF.divErr[s] = fmpMsg(e); } } }
    else { const btn = document.createElement("button"); await addFromFmp(null, { syms, log, btn }); }
  } finally { renderPf(); }
}
$("#pf-root").addEventListener("click", (e) => {
  const t = e.target;
  if (t.closest("[data-pf-add]")) { pfRead(); PF.cfg.legs.push({ sym: "", w: 0 }); renderPf(); const ins = $$("[data-pf-sym]"); ins[ins.length - 1].focus(); return; }
  const del = t.closest("[data-pf-del]"); if (del) { pfRead(); PF.cfg.legs.splice(+del.dataset.pfDel, 1); pfSave(); renderPf(); return; }
  const f = t.closest("[data-pf-fetch]"); if (f) { pfRead(); pfFetch(f.dataset.pfFetch.split(","), false); return; }
  const dv = t.closest("[data-pf-divs]"); if (dv) { pfRead(); pfFetch(dv.dataset.pfDivs.split(","), true); return; }
  if (t.closest("#pf-run")) { pfGo(); return; }
  const nd = t.closest("[data-pf-nodiv]"); if (nd) { PF.noDivOk = nd.dataset.pfNodiv; pfGo(); return; }
  if (t.closest("[data-pf-asym]")) pfAsSymbol();
});
// The portfolio (without a timing rule, dividends reinvested) as one price series: open = high = low = close = value index.
async function pfAsSymbol() {
  const en = I18N.lang === "en", c = { ...PF.cfg, reinvest: true, timing: { src: "" } }, r = pfBacktest(c, true);
  if (!r) { toast(en ? "Run the portfolio first." : "先にポートフォリオを計算してください。"); return; }
  // The name carries the rebalancing and a short hash of every setting, so different portfolios never overwrite each other.
  const idSrc = JSON.stringify([r.legs.map((l, k) => [l.sym, Math.round(r.W[k] * 1e6)]), c.rebal, c.cost, r.dates[0], r.dates[r.dates.length - 1]]);
  let hh = 2166136261; for (let i = 0; i < idSrc.length; i++) hh = Math.imul(hh ^ idSrc.charCodeAt(i), 16777619) >>> 0;
  const sym = "PF:" + r.legs.map((l, k) => l.sym + Math.round(r.W[k] * 100)).join("+") + "/" + { none: "N", month: "M", quarter: "Q", year: "Y" }[c.rebal] + "-" + hh.toString(16).slice(0, 4);
  const rows = r.dates.map((d, i) => { const v = Math.round((r.eq[i] / c.cap) * 100 * 1e4) / 1e4; return { date: d, open: v, high: v, low: v, close: v, volume: 0 }; });
  const sep = en ? ", " : "、", parts = [r.legs.map((l, k) => `${l.sym} ${Math.round(r.W[k] * 100)}%`).join(" + "), { none: en ? "no rebalancing" : "リバランスなし", month: en ? "monthly rebalancing" : "毎月リバランス", quarter: en ? "quarterly rebalancing" : "四半期リバランス", year: en ? "yearly rebalancing" : "毎年リバランス" }[c.rebal], en ? "dividends reinvested" : "配当再投資", todayStr()];
  const meta = { basis: "portfolio", source: en ? `Portfolio (${parts.join(sep)})` : `ポートフォリオ（${parts.join(sep)}）` };
  state.series[sym] = toSeries(rows.slice()); state.meta[sym] = { ...meta, updated: Date.now(), saved: false };
  NAMES[sym] = en ? "Portfolio" : "ポートフォリオ";
  try { if (await within(30000, savePrices(sym, rows, meta, true), sym)) state.meta[sym].saved = true; } catch (e) { console.warn(e); }
  wantSym = sym; renderSymbols(); renderLib(); renderAkeInfo();
  showView($("#t-bt")); window.scrollTo({ top: 0 }); rerun();
  toast(en ? `Added ${sym}. Its price is the portfolio value (start = 100); trades fill at that day's value.` : `${sym} を追加しました。値はポートフォリオの評価額（開始 = 100）で、売買はその日の値で約定します。`);
}
// Dividend history of a holding: "ok" (fetched, possibly with no payments), "none" (synthetic or a portfolio
// symbol, whose value already includes dividends), or "missing" (never fetched, or the fetch failed).
// "adj": prices already include dividends (dividend-adjusted CSV, or a portfolio symbol): never add them again.
// "none": synthetic data. "unknown": a CSV whose price basis is not known: dividends are not added.
// Only "ok" adds dividends; "missing" means price-only data whose history is not loaded.
function divState(sym) {
  const b = (state.meta[sym] || {}).basis;
  if (b === "sample") return "none";
  if (b === "adj" || b === "portfolio") return "adj";
  if (b === "unk") return "unknown";
  return state.divs[sym] ? "ok" : "missing";
}
function pfStale(html) {
  PF.last = null; const el = $("#pf-res");
  if (el) el.innerHTML = `<div class="rh"><h1>${I18N.lang === "en" ? "Result" : "結果"}</h1></div>${html}`;
}
async function pfGo() {
  {
    pfRead();
    const en = I18N.lang === "en", need = [...PF.cfg.legs.map((l) => l.sym), PF.cfg.bench].filter((x) => x && state.series[x] && divState(x) === "missing" && !PF.divErr[x]);
    if (need.length && state.mcp) {
      const btn = $("#pf-run"); btn.disabled = true;
      for (const s of need) { $("#pf-log").textContent = en ? `Fetching dividend history for ${s}…` : `${s} の配当の履歴を取得中…`; try { await loadDividends(s); delete PF.divErr[s]; } catch (e) { console.warn(e); PF.divErr[s] = fmpMsg(e); } }
      btn.disabled = false;
    }
    const lab = (j, e2) => (en ? e2 : j);
    const syms = [...new Set([...PF.cfg.legs.map((l) => l.sym).filter(Boolean), ...(PF.cfg.bench ? [PF.cfg.bench] : [])])].filter((s) => state.series[s]);
    const miss = syms.filter((s) => divState(s) === "missing" || divState(s) === "unknown"), mkey = miss.slice().sort().join(",");
    $("#pf-msg").textContent = "";
    if (miss.length && PF.noDivOk !== mkey) {
      pfStale(`<div class="pfneed"><p>${lab(`${miss.join("・")} の配当を計算に入れられません（${miss.map((s) => divState(s) === "unknown" ? `${s}：CSV の価格の基準が不明` : `${s}：配当の履歴を取り込めていない`).join("、")}）。このまま計算すると配当をゼロとして扱うため、高配当の銘柄では結果が大きく変わります。`, `Dividends for ${miss.join(", ")} cannot be included (${miss.map((s) => divState(s) === "unknown" ? `${s}: CSV price basis unknown` : `${s}: dividend history not loaded`).join("; ")}). Running now treats them as paying none, which can change the result a lot for high-yield funds.`)}</p><button type="button" class="b sm" data-pf-divs="${esc(miss.filter((s) => divState(s) === "missing").join(","))}"${miss.some((s) => divState(s) === "missing") ? "" : " hidden"}>${lab("配当の履歴を取り込む", "Fetch dividend history")}</button> <button type="button" class="b sm g" data-pf-nodiv="${esc(mkey)}">${lab("配当なしとして計算する", "Run without their dividends")}</button></div>`);
      return;
    }
    const x = pfRun();
    if (!x) {
      $("#pf-msg").textContent = lab("すべての銘柄に株価がある日が 30 営業日以上必要です。期間を確かめてください。", "At least 30 trading days where every holding has prices are needed. Check the dates.");
      pfStale(`<p class="sample-note">${lab("計算できなかったため、結果を消しました。条件を直してもう一度計算してください。", "The run failed, so the previous result was cleared. Fix the settings and run again.")}</p>`);
      return;
    }
    x.noDiv = miss;
    PF.last = x; renderPf(); if (innerWidth < 1000) requestAnimationFrame(() => $("#pf-res").scrollIntoView({ block: "start", behavior: "smooth" }));
  }
}
$("#pf-root").addEventListener("change", (e) => { if (e.target.matches("[data-pf-sym],[data-pf-w],input[name=pf-rebal],input[name=pf-reinv],#pf-bench,#pf-tm,#pf-sig")) { pfRead(); renderPf(); } else if (e.target.closest(".pfform")) pfRead(); });
document.addEventListener("langchange", () => { if (!$("#v-pf").hidden) renderPf(); });

const CTS_URL = () => `https://tradermonty.github.io/claude-trading-skills/${I18N.lang === "en" ? "en" : "ja"}/`;
const skillUrl = (k) => CTS_URL() + "skills/" + encodeURIComponent(k) + "/";
function renderReadCts() {
  const el = $("#read-cts"); if (!el) return;
  const en = I18N.lang === "en", tip = en ? "Claude Trading Skills: an open-source set of trading skills for Claude (market analysis, screening, backtest review and more)" : "Claude Trading Skills：Claude に読み込ませて使う、トレード用のスキル集（オープンソース）。相場の分析、銘柄選び、バックテストの見直しなど 80 近くの手順が入っています。";
  el.innerHTML = en ? `Uses the methods of <a href="${CTS_URL()}" target="_blank" rel="noopener" title="${esc(tip)}">Claude Trading Skills</a> (open-source trading skills for Claude)` : `<a href="${CTS_URL()}" target="_blank" rel="noopener" title="${esc(tip)}">Claude Trading Skills</a>（Claude 用のトレードのスキル集）の考え方で読みます`;
  const sk = { explain: null, validate: "backtest-expert", improve: "edge-strategy-designer" };
  $$("#read [data-read]").forEach((b) => { const k = sk[b.dataset.read]; if (k) b.title = (en ? "Based on the skill " : "スキル ") + k + (en ? "" : " の考え方を使います"); });
}
document.addEventListener("langchange", renderReadCts); renderReadCts();
// ---------- Playground: calculators that need no data ----------
const PG = (() => { try { return JSON.parse(localStorage.getItem("cts-pg")) || {}; } catch { return {}; } })();
const pgv = (k, d) => (PG[k] != null && isFinite(PG[k]) ? PG[k] : d);
function pgRng(seed) { let x = seed >>> 0; return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 4294967296); }
function renderPg() {
  const root = $("#pg-root"); if (!root) return;
  const en = I18N.lang === "en", lab = (j, e) => (en ? e : j);
  const inp = (k, label, d, o = {}) => `<div class="fld"><label for="pg-${k}">${label}</label><input id="pg-${k}" data-pg="${k}" type="${o.range ? "range" : "number"}" min="${o.min ?? 0}" max="${o.max ?? 1e9}" step="${o.step ?? "any"}" value="${pgv(k, d)}" inputmode="decimal"></div>`;
  root.innerHTML = `<div class="ch"><h1>Playground</h1><p>${lab("データがなくても使える計算機です。数字を変えると、その場で答えが変わります。", "Calculators that need no price data. Change a number and the answer updates at once.")}</p></div>
  <div class="pggrid">
   <section class="cbox" id="pg-dd"><h2>${lab("下げたら、どれだけ上がれば戻る？", "How much gain undoes a loss?")}</h2>
    ${inp("loss", lab("下げの大きさ（%）", "Loss (%)"), 34, { range: true, min: 1, max: 90, step: 1 })}
    <div class="pgout" id="pg-dd-out"></div></section>
   <section class="cbox" id="pg-ps"><h2>${lab("1 回の売買で何株買う？", "How many shares per trade?")}</h2>
    <div class="row2">${inp("acct", lab("口座の金額（USD）", "Account (USD)"), 100000, { min: 100 })}${inp("risk", lab("1 回で失ってよい割合（%）", "Risk per trade (%)"), 1, { min: 0.1, max: 20, step: 0.1 })}</div>
    <div class="row2">${inp("entry", lab("買う値段", "Entry price"), 50, { min: 0.01 })}${inp("stop", lab("損切りの値段", "Stop price"), 46, { min: 0.01 })}</div>
    <div class="pgout" id="pg-ps-out"></div></section>
   <section class="cbox" id="pg-ex"><h2>${lab("この勝ち方で、続けると儲かる？", "Does this win pattern pay over time?")}</h2>
    <div class="row2">${inp("win", lab("勝率（%）", "Win rate (%)"), 40, { min: 1, max: 99, step: 1 })}${inp("n", lab("売買の回数", "Number of trades"), 100, { min: 10, max: 5000, step: 10 })}</div>
    <div class="row2">${inp("aw", lab("勝ったときの平均（%）", "Average win (%)"), 6, { min: 0.1, step: 0.1 })}${inp("al", lab("負けたときの平均（%）", "Average loss (%)"), 3, { min: 0.1, step: 0.1 })}</div>
    <div class="pgout" id="pg-ex-out"></div></section>
   <section class="cbox" id="pg-ru"><h2>${lab("大きく負ける確率は？（2,000 回の試し）", "How likely is a deep loss? (2,000 trials)")}</h2>
    <div class="row2">${inp("rwin", lab("勝率（%）", "Win rate (%)"), 40, { min: 1, max: 99, step: 1 })}${inp("rr", lab("損益比（平均の勝ち ÷ 平均の負け）", "Payoff (avg win ÷ avg loss)"), 2, { min: 0.1, step: 0.1 })}</div>
    <div class="row2">${inp("rrisk", lab("1 回で失う割合（%）", "Risk per trade (%)"), 2, { min: 0.1, max: 50, step: 0.1 })}${inp("rdd", lab("「大きな負け」とみなす下落（%）", "Deep loss means a drop of (%)"), 30, { min: 5, max: 95, step: 1 })}</div>
    ${inp("rn", lab("売買の回数", "Number of trades"), 200, { min: 10, max: 2000, step: 10 })}
    <div class="pgout" id="pg-ru-out"></div></section>
  </div>
  <p class="help">${lab("どれも単純にした計算です。実際の売買では、手数料や約定のずれ、勝ち負けの偏りで結果が変わります。", "Every calculator is simplified. Real trading adds costs, slippage and streaks that change the result.")}</p>`;
  pgCalc();
}
function pgCalc() {
  if (!$("#pg-root") || !$("#pg-dd-out")) return;
  const en = I18N.lang === "en", lab = (j, e) => (en ? e : j), v = (k) => parseFloat($(`#pg-${k}`).value);
  $$("[data-pg]").forEach((i) => (PG[i.dataset.pg] = parseFloat(i.value))); try { localStorage.setItem("cts-pg", JSON.stringify(PG)); } catch { }
  const big = (l, x, d) => `<div><div class="l">${l}</div><div class="v">${x}</div>${d ? `<div class="d">${d}</div>` : ""}</div>`;
  // 1. drawdown recovery
  { const L = v("loss") / 100, g = L / (1 - L), yrs = Math.log(1 / (1 - L)) / Math.log(1.08);
    const rows = [10, 20, 30, 40, 50, 60, 75].map((x) => { const gg = x / (100 - x); return `<div class="pgbar${Math.abs(x - v("loss")) < 5 ? " on" : ""}"><span>−${x}%</span><div><i style="width:${Math.min(100, (gg / 3) * 100)}%"></i></div><span>+${Math.round(gg * 100)}%</span></div>`; }).join("");
    $("#pg-dd-out").innerHTML = `<div class="ckpi">${big(lab("下げ", "Loss"), "−" + v("loss") + "%")}${big(lab("戻すのに必要な上昇", "Gain needed to recover"), "+" + (g * 100).toFixed(1) + "%")}${big(lab("年 +8% なら", "At +8% a year"), yrs.toFixed(1) + lab(" 年", " years"))}</div><div class="pgbars">${rows}</div><p class="cnote">${lab(`$100,000 が ${fmtUsd(100000 * (1 - L))} に減ると、戻すには ${fmtUsd(100000 * L)} の上乗せ、つまり今の額の ${(g * 100).toFixed(1)}% の上昇が要ります。下げが深いほど、戻すのは急に大変になります。`, `If $100,000 falls to ${fmtUsd(100000 * (1 - L))}, getting back needs ${fmtUsd(100000 * L)} more: a ${(g * 100).toFixed(1)}% gain on what is left. The deeper the loss, the faster the climb back grows.`)}</p>`; }
  // 2. position size
  { const acct = v("acct"), risk = v("risk") / 100, e = v("entry"), st = v("stop"), per = e - st;
    if (!(per > 0)) $("#pg-ps-out").innerHTML = `<p class="err">${lab("損切りの値段は、買う値段より低くしてください。", "Set the stop below the entry price.")}</p>`;
    else { const sh = Math.floor((acct * risk) / per), pos = sh * e;
      $("#pg-ps-out").innerHTML = `<div class="ckpi">${big(lab("買う株数", "Shares"), sh.toLocaleString())}${big(lab("買う金額", "Position"), fmtUsd(pos), `${lab("口座の", "")} ${fmtPct(pos / acct, 1)}${lab("", " of the account")}`)}${big(lab("損切りで失う額", "Loss at the stop"), fmtUsd(sh * per), `${lab("1 株あたり", "per share")} $${per.toFixed(2)}${en ? " (" : "（"}${fmtPct(per / e, 1)}${en ? ")" : "）"}`)}</div>${pos > acct ? `<p class="cnote dn">${lab("買う金額が口座の金額を超えます。損切りを遠くするか、失ってよい割合を下げてください。", "The position is larger than the account. Widen the stop or lower the risk.")}</p>` : ""}<p class="cnote">${lab(`損切りまでの幅が狭いほど、同じ損失の上限で多く買えます。利益目標を損切り幅の 2 倍（$${(e + 2 * per).toFixed(2)}）に置くと、勝ったときは ${fmtUsd(2 * sh * per)} です。`, `A tighter stop lets you buy more for the same loss limit. A target at twice the stop distance ($${(e + 2 * per).toFixed(2)}) would make ${fmtUsd(2 * sh * per)} on a win.`)}</p>`; } }
  // 3. expectancy
  { const p = v("win") / 100, aw = v("aw"), al = v("al"), n = v("n"), ex = p * aw - (1 - p) * al, pf = (p * aw) / ((1 - p) * al), be = al / (aw + al), streak = Math.log(n) / Math.log(1 / (1 - p));
    $("#pg-ex-out").innerHTML = `<div class="ckpi">${big(lab("1 回あたりの期待値", "Expectancy per trade"), `<span class="${cls(ex)}">${ex >= 0 ? "+" : "−"}${Math.abs(ex).toFixed(2)}%</span>`)}${big(lab("プロフィットファクター", "Profit factor"), isFinite(pf) ? pf.toFixed(2) : "—", lab("1 より大きければプラス", "above 1 is profitable"))}${big(lab("トントンになる勝率", "Break-even win rate"), fmtPct(be, 0))}${big(lab(`${n} 回で起きやすい最長の連敗`, `Likely longest losing streak in ${n}`), Math.round(streak) + lab(" 回", ""))}</div><p class="cnote">${ex > 0 ? lab(`勝率 ${v("win")}% でも、勝ちが負けの ${(aw / al).toFixed(1)} 倍あれば、続けるとプラスになります。ただし ${Math.round(streak)} 連敗くらいは普通に起きるので、その間も続けられる大きさで売買することが大切です。`, `Even at a ${v("win")}% win rate, wins ${(aw / al).toFixed(1)}× the size of losses pay off over time. Still, a streak of about ${Math.round(streak)} losses is normal, so size trades to survive it.`) : lab(`この組み合わせでは、続けるほど減っていきます。勝率を ${fmtPct(be, 0)} より上げるか、勝ちを大きく、負けを小さくする必要があります。`, `This mix loses money over time. You need a win rate above ${fmtPct(be, 0)}, or bigger wins and smaller losses.`)}</p>`; }
  // 4. risk of ruin (Monte Carlo, fixed-fraction)
  { const p = v("rwin") / 100, rr = v("rr"), f = v("rrisk") / 100, lim = v("rdd") / 100, n = Math.round(v("rn")), T = 2000, rnd = pgRng(20261213);
    let hit = 0; const fin = [], mdds = [];
    for (let t = 0; t < T; t++) { let eq = 1, pk = 1, md = 0, h = false; for (let i = 0; i < n; i++) { eq *= rnd() < p ? 1 + f * rr : 1 - f; if (eq > pk) pk = eq; const dd = 1 - eq / pk; if (dd > md) md = dd; if (dd >= lim) h = true; } if (h) hit++; fin.push(eq); mdds.push(md); }
    fin.sort((a, b) => a - b); mdds.sort((a, b) => a - b);
    const q = (a, x) => a[Math.min(a.length - 1, Math.floor(a.length * x))];
    $("#pg-ru-out").innerHTML = `<div class="ckpi">${big(lab(`途中で −${v("rdd")}% まで下げる確率`, `Chance of a −${v("rdd")}% drop on the way`), `<span class="${hit / T > 0.2 ? "dn" : ""}">${fmtPct(hit / T, 1)}</span>`)}${big(lab("最後の資産（真ん中の値）", "Final equity (median)"), `<span class="${cls(q(fin, 0.5) - 1)}">${sgnPct(q(fin, 0.5) - 1)}</span>`, `${lab("悪いほうから 10%", "worst 10%")} ${sgnPct(q(fin, 0.1) - 1)}`)}${big(lab("最大の下げ（真ん中の値）", "Max drawdown (median)"), "−" + (q(mdds, 0.5) * 100).toFixed(1) + "%", `${lab("悪いほうから 10%", "worst 10%")} −${(q(mdds, 0.9) * 100).toFixed(1)}%`)}</div><p class="cnote">${lab(`同じ勝率と損益比でも、1 回で失う割合を ${v("rrisk")}% から半分にすると、大きく負ける確率はぐっと下がります。数字を変えて確かめてください。`, `With the same win rate and payoff, halving the risk per trade from ${v("rrisk")}% cuts the chance of a deep loss sharply. Try it.`)}</p>`; }
}
$("#pg-root").addEventListener("input", (e) => { if (e.target.matches("[data-pg]")) pgCalc(); });
document.addEventListener("langchange", () => { if (!$("#v-pg").hidden) renderPg(); });

// On narrow screens the open tab can sit past the right edge of the scrolling tab bar: bring it into view.
{ const nav = document.querySelector('nav[role="tablist"]'), t = nav && nav.querySelector('[aria-selected="true"]');
  if (nav && t && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = Math.max(0, t.offsetLeft - nav.offsetLeft - 16); }
// ---------- my cards: strategy cards the user makes with Claude (same format as data/strategies.json) ----------
// Claude writes the hypothesis, rule and rejection test; the page computes every number. Cards are saved in this
// browser as experiments-table records with id "card:...", start as hypotheses, and are kept apart from the
// official cards. Knowledge from Claude Trading Skills comes from data/cts-skills.json (condensed SKILL.md notes).
const MYC = { skills: null, chat: [], cands: null, draft: null, busy: false, origin: "all", fav: false };
const CARD_CHECKS = ["mdd_vs_bh", "cagr_gap", "trades", "cagr", "trades_per_year"];
function mycSkills() {
  if (MYC.skills) return Promise.resolve(MYC.skills);
  return fetch("data/cts-skills.json").then((r) => r.json()).then((d) => (MYC.skills = d)).catch(() => (MYC.skills = { skills: [] }));
}
const isMine = (c) => c && c.origin === "user";
function allCards() { return [...(CARDS.data || []), ...state.mycards]; }
function cardById(id) { return allCards().find((x) => x.id === id) || (MYC.draft && MYC.draft.id === id ? MYC.draft : null); }
function bi(v, n) { // {ja, en} with string fallback
  const s = (x) => (typeof x === "string" ? x.slice(0, n || 400) : "");
  if (typeof v === "string") return { ja: s(v), en: s(v) };
  return v && typeof v === "object" ? { ja: s(v.ja || v.en), en: s(v.en || v.ja) } : { ja: "", en: "" };
}
function biList(v) {
  const arr = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === "string").map((x) => x.slice(0, 300)).slice(0, 6) : []);
  if (Array.isArray(v)) return { ja: arr(v), en: arr(v) };
  return v && typeof v === "object" ? { ja: arr(v.ja || v.en), en: arr(v.en || v.ja) } : { ja: [], en: [] };
}
// Turn any card-shaped object (Claude's answer or an imported file) into a safe user card, or throw.
function normCard(v, prev) {
  if (!v || typeof v !== "object") throw new Error("no card");
  const rule = v.rule, errs = RULES.check(rule);
  if (errs.length) throw new Error(errs.slice(0, 3).join("; "));
  const sym = String(v.symbol || (prev && prev.symbol) || "SPY").toUpperCase().replace(/[^A-Z0-9.:+\-\/^]/g, "").slice(0, 32) || "SPY";
  const known = new Set(((MYC.skills || {}).skills || []).map((x) => x.id));
  const rej = (Array.isArray(v.reject_if) ? v.reject_if : []).filter((k) => k && CARD_CHECKS.includes(k.check)).map((k) => {
    const o = { check: k.check };
    if (k.check === "cagr_gap") o.max_pt = Math.max(0, Math.min(50, +k.max_pt || 3));
    if (k.check === "trades") o.min = Math.max(1, Math.min(1000, Math.round(+k.min || 10)));
    if (k.check === "cagr") o.min_pct = Math.max(-50, Math.min(100, +k.min_pct || 0));
    if (k.check === "trades_per_year") o.max = Math.max(0.1, Math.min(500, +k.max || 5));
    return o;
  }).slice(0, 5);
  const ex = v.execution || {}, pr = v.period || {}, now = todayStr();
  return {
    id: prev && prev.id ? prev.id : "card:" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    origin: "user", version: prev ? (prev.version || 1) + (prev.saved ? 1 : 0) : 1, parent_id: prev && prev.saved ? prev.id : (prev && prev.parent_id) || null,
    created_at: (prev && prev.created_at) || now, updated_at: now, favorite: !!(prev && prev.favorite),
    status: ["hypothesis", "backtested", "rejected"].includes(v.status) && prev ? v.status : "hypothesis",
    category: String(v.category || "other").slice(0, 30),
    name: bi(v.name, 60), question: bi(v.question), symbol: sym,
    data: RULES.usesBreadth(rule) ? ["daily", "breadth"] : ["daily"],
    rule_text: bi(v.rule_text, 600), rule,
    execution: { lag: [1, 2, 3].includes(+ex.lag) ? +ex.lag : 1, cost_bps: Math.max(0, Math.min(500, +ex.cost_bps >= 0 ? +ex.cost_bps : 5)) },
    period: pr.from && /^\d{4}-\d{2}-\d{2}$/.test(pr.from) ? { from: pr.from } : { years: Math.max(1, Math.min(40, Math.round(+pr.years || 20))) },
    reject_if: rej.length ? rej : [{ check: "mdd_vs_bh" }, { check: "trades", min: 10 }],
    pitfalls: biList(v.pitfalls), unsupported: biList(v.unsupported),
    skills: (Array.isArray(v.skills) ? v.skills : []).map(String).filter((x) => known.size === 0 || known.has(x)).slice(0, 5),
    source: bi(v.source || (prev && prev.source) || { ja: "Claude との相談から作成", en: "Made with Claude" }, 200),
    notes: typeof v.notes === "string" ? v.notes.slice(0, 1000) : (prev && prev.notes) || "",
  };
}
async function mycSave(c) {
  const rec = { ...c, saved: Date.now() };
  const i = state.mycards.findIndex((x) => x.id === c.id);
  if (i >= 0) state.mycards[i] = rec; else state.mycards.unshift(rec);
  CARDS.live.clear(); $("#n-cards").textContent = allCards().length;
  if (saving()) { try { if (i >= 0) await DB.deleteExp(c.id); await DB.putExps([rec]); } catch (e) { toast((I18N.lang === "en" ? "Could not save: " : "保存できませんでした：") + e.message); return rec; } }
  return rec;
}
async function mycDelete(id) {
  state.mycards = state.mycards.filter((x) => x.id !== id); $("#n-cards").textContent = allCards().length;
  if (saving()) { try { await DB.deleteExp(id); } catch (e) { console.warn(e); } }
}
// ---------- Claude prompts ----------
function mycSkillText() {
  return ((MYC.skills || {}).skills || []).map((s) => `- ${s.id}: ${s.role.en}. ${s.guide}`).join("\n");
}
const MYC_LIMITS = `This page (TraderMonty Lab) backtests ONE US symbol on daily bars, long or cash only, all-in: a decision on a day's close fills at a later open; one-way costs; optional dividends; cash earns nothing. Indicators: close/open/high/low/volume, SMA, EMA, RSI, highest/lowest, n-day return, and market breadth (percent of S&P 500 stocks above their 50-day or 200-day average). Conditions can be checked daily, or only on the last trading day of each week or month. Exits: an exit condition, stop loss, take profit, trailing stop, max holding days. It cannot express: several symbols at once or switching between symbols, ranking, fundamentals, VIX or other series, shorting, leverage changes, position sizing or volatility targeting, intraday data.`;
function mycCandPrompt(lang) {
  const L2 = lang === "en" ? "English" : "Japanese";
  const talk = MYC.chat.map((m) => `${m.role === "user" ? "Trader" : "You"}: ${m.text}`).join("\n");
  return `You help a trader design a testable strategy hypothesis for TraderMonty Lab, drawing on Claude Trading Skills (github.com/tradermonty/claude-trading-skills). Reply with ONE JSON object and nothing else.

${MYC_LIMITS}

Skills you may draw on (cite only these ids):
${mycSkillText()}

Conversation so far:
${talk}

Propose 2 to 4 candidate strategies that answer the trader's latest message (if the trader asks to combine or change earlier candidates, do that). Shape:
{"reply": one or two sentences to the trader, "candidates": [{"key": "A".."D", "name": short name, "idea": one sentence on the mechanism (why it might work), "rule_text": the rule in plain words with concrete numbers, "symbol": the ticker to test, "testable": "yes" | "partly" | "no", "missing": [parts this page cannot express], "skills": [skill ids]}]}
Write reply, name, idea, rule_text and missing in ${L2}. Never state or guess backtest results, returns or win rates: the page computes them. Prefer simple rules with few parameters and textbook values.`;
}
function mycCardPrompt(lang, base, ask, fixedRule) {
  const talk = MYC.chat.map((m) => `${m.role === "user" ? "Trader" : "You"}: ${m.text}`).join("\n");
  return `You write a strategy card for TraderMonty Lab, drawing on Claude Trading Skills (github.com/tradermonty/claude-trading-skills). Reply with ONE JSON object and nothing else.

${MYC_LIMITS}

Skills you may draw on (cite only these ids):
${mycSkillText()}

The card's "rule" must follow this specification exactly:
<<<
${RULES.SPEC.split("\n\nRules for you:")[0]}
>>>

Card JSON shape:
{"card": {"name": {"ja": ..., "en": ...} (max 40 chars each), "question": {"ja","en"} (the hypothesis as one question), "category": "timing" | "trend" | "mean-reversion" | "breakout" | "breadth" | "other", "symbol": ticker, "rule_text": {"ja","en"} (the rule in plain words), "rule": Rule, "execution": {"lag": 1, "cost_bps": 5}, "period": {"years": 20}, "reject_if": [rejection tests decided before seeing results, 2-4 of: {"check":"mdd_vs_bh"} (max drawdown must be shallower than buy and hold), {"check":"cagr_gap","max_pt":N} (CAGR at most N points below buy and hold), {"check":"trades","min":N} (at least N closed trades), {"check":"cagr","min_pct":N}, {"check":"trades_per_year","max":N} (at most N closed trades a year on average)], "pitfalls": {"ja": [...], "en": [...]} (2-4 points following backtest-expert and edge-strategy-reviewer), "unsupported": {"ja": [...], "en": [...]} (parts of the idea this page cannot express; empty if none), "skills": [skill ids you drew on]}}
Write both Japanese and English. Never include backtest results, returns, win rates or any performance numbers: the page computes them. Keep the trader's numbers; when they give none, use textbook values and say so in pitfalls.
${talk ? `\nConversation so far:\n${talk}\n` : ""}${base ? `\nCurrent card (revise it as the trader asks, keep what they did not ask to change):\n${JSON.stringify({ name: base.name, question: base.question, symbol: base.symbol, rule_text: base.rule_text, rule: base.rule, execution: base.execution, period: base.period, reject_if: base.reject_if, pitfalls: base.pitfalls, unsupported: base.unsupported, skills: base.skills })}\n` : ""}${fixedRule ? `\nUse exactly this rule, unchanged, and write the rest of the card around it:\n${JSON.stringify(fixedRule)}\n` : ""}
The trader asks: ${ask}`;
}
async function mycAsk(prompt) {
  if (!state.sample && state.samplePromise) await state.samplePromise;
  if (!state.sample) throw new Error(I18N.lang === "en" ? "Claude cannot be called in this view. Open the page in claude.ai in a browser." : "この表示では Claude を呼べません。claude.ai のブラウザ版で開くと使えます。");
  try { return (await state.sample(prompt, { modelTier: "default" })).text; }
  catch (e) {
    if (e && e.code === "not_granted") throw new Error(I18N.lang === "en" ? "Using Claude was not allowed." : "Claude の利用が許可されませんでした。");
    if (e && e.code === "rate_limited") throw new Error(I18N.lang === "en" ? "Claude is busy. Wait a moment and try again." : "Claude が混み合っています。少し待ってからもう一度押してください。");
    throw e;
  }
}
const jsonOf = (t) => { if (t && typeof t === "object") return t; const m = String(t || "").match(/\{[\s\S]*\}/); if (!m) throw new Error("no JSON"); return JSON.parse(m[0]); };
async function mycCandidates(text) {
  await mycSkills();
  MYC.chat.push({ role: "user", text: text.slice(0, 2000) });
  const v = jsonOf(await mycAsk(mycCandPrompt(I18N.lang)));
  const cands = (Array.isArray(v.candidates) ? v.candidates : []).slice(0, 4).map((c, i) => ({
    key: String(c.key || "ABCD"[i]).slice(0, 2), name: String(c.name || "").slice(0, 60), idea: String(c.idea || "").slice(0, 300), rule_text: String(c.rule_text || "").slice(0, 500),
    symbol: String(c.symbol || "SPY").toUpperCase().slice(0, 12), testable: ["yes", "partly", "no"].includes(c.testable) ? c.testable : "partly",
    missing: (Array.isArray(c.missing) ? c.missing : []).map(String).slice(0, 4), skills: (Array.isArray(c.skills) ? c.skills : []).map(String).slice(0, 4),
  }));
  if (!cands.length) throw new Error("no candidates");
  MYC.chat.push({ role: "claude", text: (v.reply ? v.reply + " " : "") + cands.map((c) => `${c.key}: ${c.name} (${c.symbol}) ${c.rule_text}`).join(" / ") });
  MYC.cands = { reply: String(v.reply || "").slice(0, 400), list: cands };
}
async function mycMakeCard(ask, base, fixedRule) {
  await mycSkills();
  let last = "";
  for (let k = 0; k < 2; k++) {
    const t = await mycAsk(mycCardPrompt(I18N.lang, base, ask + (last ? `\n(Your previous answer was rejected: ${last}. Fix it.)` : ""), fixedRule));
    try {
      const v = jsonOf(t), raw = v.card || v;
      if (fixedRule) raw.rule = fixedRule;
      const c = normCard(raw, base);
      MYC.chat.push({ role: "user", text: ask.slice(0, 600) }, { role: "claude", text: `Card: ${c.name.en} (${c.symbol}) ${c.rule_text.en}` });
      return c;
    } catch (e) { last = String(e.message || e).slice(0, 200); }
  }
  throw new Error((I18N.lang === "en" ? "Claude's card did not pass the rule check: " : "Claude が作ったカードがルールの確認を通りませんでした：") + last);
}
// ---------- views ----------
function mycComposer() {
  const en = I18N.lang === "en", lab = (j, e) => (en ? e : j);
  const cands = MYC.cands ? `<div class="mycc">${MYC.cands.reply ? `<p class="myreply">${esc(MYC.cands.reply)}</p>` : ""}${MYC.cands.list.map((c) => `<div class="cbox"><div class="ctags"><span class="badge pr">${esc(c.key)}</span><span class="badge">${esc(c.symbol)}</span><span class="badge ${c.testable === "yes" ? "ok" : c.testable === "no" ? "ng" : ""}">${{ yes: lab("このページで検証できる", "Testable here"), partly: lab("一部だけ検証できる", "Partly testable"), no: lab("このページでは検証できない", "Not testable here") }[c.testable]}</span></div><h2>${esc(c.name)}</h2><p>${esc(c.idea)}</p><p class="cnote">${esc(c.rule_text)}</p>${c.missing.length ? `<p class="cnote">${lab("表せない部分：", "Left out: ")}${esc(c.missing.join(lab("、", "; ")))}</p>` : ""}${c.skills.length ? `<div class="ctags">${c.skills.map((x) => `<a class="badge" href="${skillUrl(x)}" target="_blank" rel="noopener">${esc(x)}</a>`).join("")}</div>` : ""}<button type="button" class="b sm" data-myc-pick="${esc(c.key)}"${c.testable === "no" ? " disabled" : ""}>${lab("この案でカードを作る", "Make a card from this")}</button></div>`).join("")}</div>` : "";
  const talk = MYC.chat.length ? `<details class="mychat"><summary>${lab(`これまでの相談（${MYC.chat.length} 件）`, `Conversation so far (${MYC.chat.length})`)}</summary><ul>${MYC.chat.map((m) => `<li><b>${m.role === "user" ? lab("あなた", "You") : "Claude"}</b> ${esc(m.text)}</li>`).join("")}</ul></details>` : "";
  return `<div class="cdet">
   <button type="button" class="b g back" data-card-back>← ${lab("戦略カードの一覧", "All strategy cards")}</button>
   <div class="ch"><h1>${lab("Claude と戦略カードを作る", "Make a strategy card with Claude")}</h1><p>${lab("やりたいことを言葉で書くと、Claude が Claude Trading Skills の考え方を使って候補を出します。候補を選ぶか、追加で相談してからカードにします。成績の数字は Claude ではなく、このページが計算します。", "Describe what you want. Claude proposes candidates using ideas from Claude Trading Skills. Pick one, or keep talking, then turn it into a card. The numbers are computed by this page, never by Claude.")}</p></div>
   ${talk}
   <div class="cbox"><label class="lb" for="myc-text">${MYC.chat.length ? lab("追加の相談", "Your next message") : lab("やりたいこと", "What you want")}</label><textarea id="myc-text" class="in" rows="4" placeholder="${lab("例：QQQ を長く持ちたいが、2022 年のような大きな下げはできるだけ避けたい。売買は年 5 回以内にしたい。", "e.g. I want to hold QQQ long term but avoid big declines like 2022, with at most 5 trades a year.")}"></textarea>
    <div class="cacts"><button type="button" class="b p" data-myc-ask>${MYC.chat.length ? lab("相談する", "Send") : lab("候補を出してもらう", "Get candidates")}</button>${MYC.chat.length ? `<button type="button" class="b" data-myc-direct>${lab("この内容で直接カードにする", "Make a card from this message")}</button><button type="button" class="b g" data-myc-reset>${lab("最初からやり直す", "Start over")}</button>` : ""}</div>
    <p class="help" id="myc-log" aria-live="polite"></p></div>
   ${cands}
  </div>`;
}
function mycRunning(on, msg) {
  MYC.busy = on; $$("[data-myc-ask],[data-myc-pick],[data-myc-direct],[data-myc-edit],[data-myc-save]").forEach((b) => (b.disabled = on));
  const log = $("#myc-log"); if (log) log.innerHTML = on ? `<span class="spin" aria-hidden="true"></span>${esc(msg)}` : esc(msg || "");
}
async function mycDo(fn, msg) {
  if (MYC.busy) return; mycRunning(true, msg);
  try { await fn(); mycRunning(false, ""); renderCards(); window.scrollTo({ top: 0 }); }
  catch (e) { console.error(e); mycRunning(false, (I18N.lang === "en" ? "Could not finish: " : "うまくいきませんでした：") + String(e.message || e).slice(0, 200)); }
}
function mycFromRule(o) {
  MYC.chat = [{ role: "user", text: (o.text || o.summary || o.name || "").slice(0, 1000) }]; MYC.cands = null;
  CARDS.open = "new"; showView($("#t-cards")); renderCards();
  mycDo(async () => { MYC.draft = await mycMakeCard(I18N.lang === "en" ? "Write a strategy card for this saved rule." : "この保存したルールを戦略カードにしてください。", null, o.rule); CARDS.open = MYC.draft.id; }, I18N.lang === "en" ? "Claude is writing the card…" : "Claude がカードを書いています…");
}
async function mycImport(file) {
  const en = I18N.lang === "en";
  try {
    await mycSkills();
    const j = JSON.parse(await file.text()), list = Array.isArray(j) ? j : Array.isArray(j.cards) ? j.cards : [j];
    let n = 0, bad = 0;
    for (const raw of list.slice(0, 50)) {
      try {
        const c = normCard(raw, null);
        if (raw && typeof raw.id === "string" && raw.origin === "user" && raw.id.startsWith("card:") && !cardById(raw.id)) c.id = raw.id;
        if (raw && raw.name) c.source = bi(raw.source || { ja: "読み込んだカード", en: "Imported card" }, 200);
        await mycSave(c); n++;
      } catch { bad++; }
    }
    toast(en ? `Imported ${n} card(s) as hypotheses${bad ? `; skipped ${bad}` : ""}.` : `${n} 枚のカードを「仮説」として読み込みました${bad ? `（${bad} 枚は形が合わず読み込めませんでした）` : ""}。`);
    CARDS.origin = "mine"; renderCards();
  } catch (e) { toast((en ? "Could not read the file: " : "ファイルを読めませんでした：") + e.message); }
}
function mycDetailTop(c) {
  const en = I18N.lang === "en", lab = (j, e) => (en ? e : j), saved = state.mycards.some((x) => x.id === c.id);
  if (!isMine(c)) return `<div class="mybar"><button type="button" class="b sm g" data-myc-fork="${esc(c.id)}">${lab("このカードをもとに自分のカードを作る", "Make my own card from this one")}</button></div>`;
  if (!saved) return `<div class="sample-note">${lab("まだ保存していないカードです。内容を確かめてから「マイカードに保存」を押してください。成績はこのページが計算した数字です。", "This card is not saved yet. Check it, then press “Save to My cards”. The numbers are computed by this page.")} <button type="button" class="b sm p" data-myc-save>${lab("マイカードに保存", "Save to My cards")}</button></div>`;
  return `<div class="mybar"><span class="badge my">${lab("マイカード", "My card")} v${c.version || 1}</span><label>${lab("状態", "Status")} <select class="in m" data-myc-status="${esc(c.id)}">${["hypothesis", "backtested", "rejected"].map((k) => `<option value="${k}"${c.status === k ? " selected" : ""}>${en ? CSTAT[k][2] : CSTAT[k][1]}</option>`).join("")}</select></label><button type="button" class="b sm" data-myc-fav="${esc(c.id)}" aria-pressed="${!!c.favorite}">${c.favorite ? "★" : "☆"} ${lab("お気に入り", "Favorite")}</button><button type="button" class="b sm g" data-myc-del="${esc(c.id)}">${lab("削除", "Delete")}</button></div>`;
}
function mycDetailEdit(c) {
  if (!isMine(c)) return "";
  const en = I18N.lang === "en", lab = (j, e) => (en ? e : j);
  return `<section class="cbox myedit"><h2>${lab("Claude と直す", "Revise with Claude")}</h2><textarea id="myc-edit" class="in" placeholder="${lab("例：売る条件をもう少しゆるくして。見送りの条件に「年 5 回以下」を足して。", "e.g. Loosen the sell condition. Add “at most 5 trades a year” to the rejection test.")}"></textarea><div class="cacts"><button type="button" class="b" data-myc-edit="${esc(c.id)}">${lab("この内容で直してもらう", "Ask Claude to revise")}</button></div><p class="help" id="myc-log" aria-live="polite">${lab("直した版は、保存すると版の番号が 1 つ上がります。", "Saving a revised card raises its version number.")}</p></section>`;
}
function mycClick(t) {
  const en = I18N.lang === "en", val = (a) => t.closest(`[${a}]`).getAttribute(a);
  if (t.closest("[data-co]")) { CARDS.origin = val("data-co"); renderCards(); return true; }
  if (t.closest("[data-cfav]")) { CARDS.fav = !CARDS.fav; renderCards(); return true; }
  if (t.closest("[data-myc-new]")) { CARDS.open = "new"; mycSkills(); renderCards(); window.scrollTo({ top: 0 }); return true; }
  if (t.closest("[data-myc-reset]")) { MYC.chat = []; MYC.cands = null; renderCards(); return true; }
  if (t.closest("[data-myc-imp]")) { $("#myc-file").click(); return true; }
  if (t.closest("[data-myc-exp]")) { offerFile(`my-strategy-cards-${todayStr()}.json`, JSON.stringify({ schema: "tml-strategy-card/1", cards: state.mycards.map(({ saved, ...c }) => c) }, null, 1), "application/json"); return true; }
  if (t.closest("[data-myc-ask]")) {
    const text = ($("#myc-text").value || "").trim(); if (text.length < 4) { $("#myc-log").textContent = en ? "Write a little more." : "もう少し詳しく書いてください。"; return true; }
    mycDo(() => mycCandidates(text), en ? "Claude is thinking of candidates…" : "Claude が候補を考えています…"); return true;
  }
  if (t.closest("[data-myc-direct]")) {
    const text = ($("#myc-text").value || "").trim() || (en ? "Make a card from the conversation." : "ここまでの相談の内容でカードにしてください。");
    mycDo(async () => { MYC.draft = await mycMakeCard(text, null, null); CARDS.open = MYC.draft.id; }, en ? "Claude is writing the card…" : "Claude がカードを書いています…"); return true;
  }
  if (t.closest("[data-myc-pick]")) {
    const k = val("data-myc-pick"), c = MYC.cands && MYC.cands.list.find((x) => x.key === k); if (!c) return true;
    mycDo(async () => { MYC.draft = await mycMakeCard(`${en ? "Make a card from candidate" : "候補"} ${c.key}: ${c.name} (${c.symbol}). ${c.rule_text}`, null, null); CARDS.open = MYC.draft.id; }, en ? "Claude is writing the card…" : "Claude がカードを書いています…"); return true;
  }
  if (t.closest("[data-myc-save]")) { const d = MYC.draft; if (!d) return true; mycSave(d).then((rec) => { MYC.draft = null; CARDS.open = rec.id; renderCards(); toast(en ? "Saved to My cards." : "マイカードに保存しました。"); }); return true; }
  if (t.closest("[data-myc-edit]")) {
    const base = cardById(val("data-myc-edit")), ask = ($("#myc-edit").value || "").trim(); if (!base || ask.length < 3) return true;
    mycDo(async () => { MYC.draft = await mycMakeCard(ask, base, null); MYC.draft.id = base.saved ? "card:" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) : base.id; CARDS.open = MYC.draft.id; CARDS.live.clear(); }, en ? "Claude is revising the card…" : "Claude がカードを直しています…"); return true;
  }
  if (t.closest("[data-myc-fork]")) {
    const o = cardById(val("data-myc-fork")); if (!o || isAlloc(o)) return true;
    mycSkills().then(() => { const c = normCard({ ...JSON.parse(JSON.stringify(o)), source: { ja: `公式カード「${o.name.ja}」から作成`, en: `Based on the official card “${o.name.en}”` } }, null); c.parent_id = o.id; MYC.draft = c; CARDS.open = c.id; renderCards(); window.scrollTo({ top: 0 }); });
    return true;
  }
  if (t.closest("[data-myc-fav]")) { const c = cardById(val("data-myc-fav")); if (c) { c.favorite = !c.favorite; mycSave(c).then(renderCards); } return true; }
  if (t.closest("[data-myc-del]")) { const id = val("data-myc-del"); mycDelete(id).then(() => { CARDS.open = null; renderCards(); toast(en ? "Card deleted." : "カードを削除しました。"); }); return true; }
  return false;
}
$("#cards-root").addEventListener("change", (e) => {
  if (e.target.id === "myc-file" && e.target.files[0]) { mycImport(e.target.files[0]); e.target.value = ""; }
  const st = e.target.closest("[data-myc-status]"); if (st) { const c = cardById(st.dataset.mycStatus); if (c) { c.status = st.value; mycSave(c).then(renderCards); } }
});
$("#rule-card").addEventListener("click", () => { const o = currentRule(); if (o) mycFromRule(o); });
// ---------- allocation cards (TM-001): weekly target mixes from market breadth, filled at the next week's first open ----------
// The card's machine-readable definition (data/strategies.json) drives both the table shown here and alloc.js.
// Prices and dividends come only from this browser (the user's own fetches); nothing is bundled or saved into cards.
const TM_KEY = "cts-tm";
PF.mode = "manual"; PF.tmCard = "tm-001"; PF.tmLast = null;
PF.tm = (() => { try { const v = JSON.parse(localStorage.getItem(TM_KEY)); if (v && typeof v === "object") return v; } catch { } return null; })();
const tmCard = () => (CARDS.data || []).find((x) => x.id === PF.tmCard && isAlloc(x)) || null;
function tmCfg(c) {
  const pr = c.preset || {};
  if (!PF.tm || PF.tm.card !== c.id) PF.tm = { card: c.id, cap: pr.capital || 100000, cost: pr.cost_bps ?? 5, from: "", to: "", bench: true };
  return PF.tm;
}
const tmSave = () => { try { localStorage.setItem(TM_KEY, JSON.stringify(PF.tm)); } catch { } };
const tmW = (w, syms) => syms.map((s) => `${s} ${Math.round(w[s] * 100)}`).join(" / ");
function tmRuleTable(c, en) {
  const a = c.allocation, lab = (j, e) => (en ? e : j), syms = c.symbols;
  const row = (name, when, w) => `<tr><th scope="row">${name}</th><td>${when}</td>${syms.map((s) => `<td class="n">${w ? Math.round(w[s] * 100) + "%" : lab("前回", "previous")}</td>`).join("")}</tr>`;
  return `<div class="tbox"><table class="yr tmrule"><thead><tr><th scope="col">${lab("状態", "State")}</th><th scope="col">${lab("週末の判定（Breadth 200）", "Week-end check (Breadth 200)")}</th>${syms.map((s) => `<th scope="col">${esc(s)}</th>`).join("")}</tr></thead><tbody>
   ${row(lab("通常", "Risk On"), lab(`${a.risk_on_min}% 以上`, `${a.risk_on_min}% or more`), a.states.risk_on)}
   ${row(lab("防御", "Risk Off"), lab(`${a.risk_off_max}% 以下`, `${a.risk_off_max}% or less`), a.states.risk_off)}
   ${row(lab("継続", "Keep"), lab(`${a.risk_off_max}% 超、${a.risk_on_min}% 未満`, `above ${a.risk_off_max}%, below ${a.risk_on_min}%`), null)}
  </tbody></table></div>`;
}
// Narrow version for the settings column: one line per state.
function tmRuleList(c, en) {
  const a = c.allocation, lab = (j, e) => (en ? e : j), w = (x) => c.symbols.map((s) => `${esc(s)} ${Math.round(x[s] * 100)}`).join(" / ");
  return `<ul class="tmrl"><li><b>${lab("通常", "Risk On")}</b><span>${lab(`Breadth 200 が ${a.risk_on_min}% 以上`, `Breadth 200 ≥ ${a.risk_on_min}%`)}</span><span class="w">${w(a.states.risk_on)}</span></li><li><b>${lab("防御", "Risk Off")}</b><span>${lab(`${a.risk_off_max}% 以下`, `≤ ${a.risk_off_max}%`)}</span><span class="w">${w(a.states.risk_off)}</span></li><li><b>${lab("継続", "Keep")}</b><span>${lab("その間", "in between")}</span><span class="w">${lab("前回の配分", "previous mix")}</span></li></ul>`;
}
function tmCardDetail(c) {
  const en = I18N.lang === "en", lab = (j, e) => (en ? e : j), pr = c.preset || {}, notes = L(c.symbol_notes) || {};
  return `<div class="cdet">
   <button type="button" class="b g back" data-card-back>← ${lab("戦略カードの一覧", "All strategy cards")}</button>
   <div class="cdh"><div class="ctags">${statusBadge(c.status)}<span class="badge">${lab("動的資産配分", "Dynamic allocation")}</span>${c.symbols.map((x) => `<span class="badge">${esc(x)}</span>`).join("")}<span class="badge">${lab("仕様", "Spec")} ${esc(c.spec_version)}</span>${(c.skills || []).map((x) => `<a class="badge" href="${skillUrl(x)}" target="_blank" rel="noopener">${esc(x)}</a>`).join("")}</div><h1>${esc(L(c.name))}</h1><p>${esc(L(c.question))}</p>${c.source ? `<p class="cnote">${lab("出典：", "Source: ")}${esc(L(c.source))}</p>` : ""}</div>
   <div class="cacts"><button type="button" class="b p" data-tm-open="${esc(c.id)}">${lab("ポートフォリオで検証", "Test in Portfolio")}</button><button type="button" class="b g" data-card-json="${esc(c.id)}">${lab("カードを JSON で書き出す", "Export card as JSON")}</button></div>
   <section class="cbox"><h2>${lab("配分のルール", "Allocation rule")}</h2>${tmRuleTable(c, en)}<p>${esc(L(c.rule_text))}</p>
    <ul class="cnote">${c.symbols.map((s) => `<li><b>${esc(s)}</b>：${esc(notes[s] || "")}</li>`).join("")}</ul></section>
   <div class="cgrid2">
    <section class="cbox"><h2>${lab("比べる相手", "Compared with")}</h2><ul><li>${esc(L(c.control.name))}${lab("：必ず比べる対照。同じ寄り付きで毎週同じ比率に戻し、Breadth は使いません。", ": the required control. Rebalanced to the same mix at the same weekly opens, without breadth.")}</li><li>${lab(`${esc(c.benchmark.symbol)} の買い持ち（任意）：初日の始値で買い、配当を再投資。データがなければこの系列だけ省きます。`, `${esc(c.benchmark.symbol)} buy and hold (optional): bought at the first open, dividends reinvested. Left out alone if its data is missing.`)}</li></ul></section>
    <section class="cbox"><h2>${lab("固定の検証条件（公式プリセット）", "Fixed test conditions (official preset)")}</h2><ul><li>${lab(`初期資金 ${fmtUsd(pr.capital)}、片道 ${pr.cost_bps} bps、端数株可`, `Starting capital ${fmtUsd(pr.capital)}, ${pr.cost_bps} bps per side, fractional shares`)}</li><li>${lab("借入・空売りなし、現金の利息と税金は含めない", "No borrowing or shorting; no cash interest or taxes")}</li><li>${lab("配当は権利落ち日の終値で同じ ETF に再投資（手数料なし）", "Dividends reinvested in the same ETF at the ex-date close (no cost)")}</li><li>${lab("各週の最終取引日の引け後に判定し、翌週最初の取引日の始値で売買。毎週リバランス", "Decide after the close on each week's last trading day; trade at the next week's first open; rebalance every week")}</li><li>${lab("閾値は固定。最適化しません", "Thresholds are fixed and never optimized")}</li></ul></section>
   </div>
   <section class="cbox"><h2>${lab("結果", "Result")}</h2><p class="cnote">${lab("このカードには成績の数字を載せていません。株価・配当・Breadth はあなたが用意し、「ポートフォリオで検証」でこの端末で計算します。その結果は試算で、カードの状態は「教育用・検証前」のまま変わりません。", "This card carries no performance numbers. You provide the prices, dividends and breadth, and “Test in Portfolio” computes them on this device. That result is an estimate; the card stays “Educational · Untested”.")}</p></section>
   <section class="cbox"><h2>${lab("気をつけること", "Pitfalls")}</h2><ul>${(L(c.pitfalls) || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul></section>
   <details class="cbox"><summary>${lab("カードの中身（JSON）", "Card contents (JSON)")}</summary><pre class="cjson">${esc(JSON.stringify(c, null, 1))}</pre></details>
  </div>`;
}
// What each symbol's data allows. Blocking problems stop the official comparison; QQQ problems only drop QQQ.
function tmDataStatus(c) {
  const en = I18N.lang === "en", lab = (j, e) => (en ? e : j), out = [];
  const req = new Set(c.dividends_required || []);
  for (const sym of [...c.symbols, c.benchmark.symbol]) {
    const s = state.series[sym], m = state.meta[sym] || {}, d = state.divs[sym], opt = sym === c.benchmark.symbol;
    const o = { sym, opt, ok: false, why: "", act: "" };
    if (!s) { o.why = lab("株価がありません", "No prices"); o.act = "fetch"; }
    else if (m.basis !== "price") { o.why = m.basis === "adj" ? lab("配当調整済みの価格です。この比較には使えません（分割調整済み・配当未調整の価格が必要）", "Dividend-adjusted prices cannot be used here (split-adjusted, dividend-unadjusted prices are needed)") : m.basis === "unk" ? lab("価格の基準が不明な CSV です。この比較には使えません", "A CSV with an unknown price basis cannot be used here") : lab("この種類のデータは使えません", "This kind of data cannot be used"); o.act = "fetch"; }
    else if (PF.divErr[sym]) { o.why = lab(`配当の取得に失敗しました（${PF.divErr[sym]}）`, `Dividend fetch failed (${PF.divErr[sym]})`); o.act = "divs"; }
    else if (!d) { o.why = lab("配当の履歴をまだ取得していません", "Dividend history not fetched yet"); o.act = "divs"; }
    else if (d.saved && m.updated && d.saved < m.updated - 864e5) { o.why = lab("配当の記録が株価より古いため、取り直してください", "The dividend record is older than the prices; fetch it again"); o.act = "divs"; }
    else if (req.has(sym) && !d.divs.length) { o.why = lab("配当の記録が空です。取得の不具合かもしれないため、ゼロとして扱いません", "The dividend record is empty. It may be a fetch problem, so it is not treated as zero"); o.act = "divs"; }
    else if (req.has(sym) && Date.parse(s.date[s.date.length - 1]) - Date.parse(d.divs[d.divs.length - 1][0]) > 70 * 864e5) { o.why = lab(`最後の配当が ${d.divs[d.divs.length - 1][0]} で、それ以降の記録がありません`, `The last dividend on record is ${d.divs[d.divs.length - 1][0]}; nothing after it`); o.act = "divs"; }
    else o.ok = true;
    o.range = s ? [s.date[0], s.date[s.date.length - 1]] : null;
    o.fetched = m.updated ? new Date(m.updated).toISOString().slice(0, 10) : "";
    o.divFetched = d && d.saved ? new Date(d.saved).toISOString().slice(0, 10) : "";
    o.nDiv = d ? d.divs.length : null;
    out.push(o);
  }
  return out;
}
function tmPresetChanges(c, t, en) {
  const pr = c.preset || {}, lab = (j, e) => (en ? e : j), ch = [];
  if (t.cap !== pr.capital) ch.push(lab(`初期資金 ${fmtUsd(pr.capital)} → ${fmtUsd(t.cap)}`, `capital ${fmtUsd(pr.capital)} → ${fmtUsd(t.cap)}`));
  if (t.cost !== pr.cost_bps) ch.push(lab(`片道コスト ${pr.cost_bps} → ${t.cost} bps`, `cost ${pr.cost_bps} → ${t.cost} bps per side`));
  if (t.from) ch.push(lab(`開始日を ${t.from} 以降に指定`, `start set to ${t.from} or later`));
  if (t.to) ch.push(lab(`終了日を ${t.to} までに指定`, `end set to ${t.to}`));
  return ch;
}
function tmRenderPf(root) {
  const en = I18N.lang === "en", lab = (j, e) => (en ? e : j);
  if (!CARDS.data) { root.innerHTML = `<p class="help">${lab("戦略カードを読み込んでいます…", "Loading strategy cards…")}</p>`; cardsLoad().then(() => renderPf()).catch(() => {}); return; }
  const c = tmCard(); if (!c) { PF.mode = "manual"; renderPf(); return; }
  const t = tmCfg(c), st = tmDataStatus(c), br = state.breadth, need = st.filter((x) => !x.ok && !x.opt);
  const ranges = st.filter((x) => !x.opt && x.range), lo = ranges.length ? ranges.map((x) => x.range[0]).sort().pop() : "", hi = ranges.length ? ranges.map((x) => x.range[1]).sort()[0] : "";
  const ovl = br && lo ? [lo > br.dates[0] ? lo : br.dates[0], hi < br.dates[br.dates.length - 1] ? hi : br.dates[br.dates.length - 1]] : null;
  const changes = tmPresetChanges(c, t, en);
  const rows = st.map((x) => `<li><div class="tmh"><b>${esc(x.sym)}</b>${x.opt ? `<small>${lab("任意", "optional")}</small>` : ""}<span class="w">${x.range ? `${x.range[0]} 〜 ${x.range[1]}` : "—"}</span></div><div><span class="badge ${x.ok ? "ok" : x.opt ? "" : "ng"}">${x.ok ? lab("使える", "Ready") : x.opt ? lab("省略", "Left out") : lab("不足", "Missing")}</span>${x.ok ? `<small>${lab(`配当 ${x.nDiv} 回 · 株価 ${x.fetched || "—"} 取得 · 配当 ${x.divFetched || "—"} 取得`, `${x.nDiv} dividends · prices fetched ${x.fetched || "—"} · dividends ${x.divFetched || "—"}`)}</small>` : `<small>${esc(x.why)}</small>`}${x.act === "fetch" ? ` <button type="button" class="b sm" data-pf-fetch="${esc(x.sym)}">${lab("FMP から取り込む", "Fetch from FMP")}</button>` : x.act === "divs" ? ` <button type="button" class="b sm" data-pf-divs="${esc(x.sym)}">${lab("配当を取得する", "Fetch dividends")}</button>` : ""}</div></li>`).join("");
  root.innerHTML = `<div class="work">
  <aside class="panel cond"><div class="ph"><span>${esc(L(c.name))}</span></div><div class="pb tmform">
   <button type="button" class="b g" data-tm-back>← ${lab("通常のポートフォリオに戻る", "Back to my portfolio")}</button>
   <p class="help">${lab("このカード専用の設定です。銘柄・比率・リバランス・タイミングはカードの定義で固定です。通常のポートフォリオの設定はそのまま残っています。", "Settings for this card only. Holdings, weights, rebalancing and timing are fixed by the card. Your own portfolio settings are kept as they were.")}</p>
   ${tmRuleList(c, en)}
   <div class="fld"><span class="lb">${lab("データ", "Data")}</span><ul class="tmdata">${rows}<li><div class="tmh"><b>Breadth 200</b><span class="w">${br ? `${br.dates[0]} 〜 ${br.dates[br.dates.length - 1]}` : "—"}</span></div><div>${br ? `<span class="badge ok">${lab("使える", "Ready")}</span>` : `<span class="badge ng">${lab("不足", "Missing")}</span> <button type="button" class="b sm" data-br-fetch>${lab("最新のブレドスを取り込む", "Fetch the latest breadth")}</button>`}</div></li></ul>
    <p class="help">${ovl ? lab(`3 銘柄と Breadth がそろう期間：${ovl[0]} 〜 ${ovl[1]}。`, `Period covered by all three ETFs and breadth: ${ovl[0]} to ${ovl[1]}.`) : ""}${lab("株価は分割調整済み・配当未調整（FMP）、配当は 1 株あたりの額を使います。", "Prices: split-adjusted, dividend-unadjusted (FMP); dividends per share.")}</p>
    <p class="help" id="pf-log" aria-live="polite"></p></div>
   <div class="row2"><div class="fld"><label for="tm-from">${lab("開始日（空欄で最初から）", "Start (empty = earliest)")}</label><input id="tm-from" type="date" value="${esc(t.from)}"></div><div class="fld"><label for="tm-to">${lab("終了日（空欄で最新まで）", "End (empty = latest)")}</label><input id="tm-to" type="date" value="${esc(t.to)}"></div></div>
   <div class="row2"><div class="fld"><label for="tm-cap">${lab("初期資金（USD）", "Starting capital (USD)")}</label><input id="tm-cap" type="number" min="100" step="100" value="${t.cap}" inputmode="numeric"></div><div class="fld"><label for="tm-cost">${lab("片道コスト（bps）", "Cost per side (bps)")}</label><input id="tm-cost" type="number" min="0" max="500" step="0.5" value="${t.cost}" inputmode="decimal"></div></div>
   <label class="chk"><input type="checkbox" id="tm-bench"${t.bench ? " checked" : ""}> ${lab(`${esc(c.benchmark.symbol)} の買い持ちも比べる（任意）`, `Also compare ${esc(c.benchmark.symbol)} buy and hold (optional)`)}</label>
   ${changes.length ? `<p class="sample-note">${lab("公式プリセットから変更しています：", "Changed from the official preset: ")}${changes.map(esc).join(lab("、", "; "))} <button type="button" class="b sm g" data-tm-preset>${lab("プリセットに戻す", "Reset to preset")}</button></p>` : ""}
   <p class="err" id="pf-msg" role="alert"></p>
   <button type="button" class="b p wide" id="tm-run"${need.length || !br ? " disabled" : ""}>${lab("TM-001 と対照を計算", "Run TM-001 and the control")}</button>
   ${need.length || !br ? `<p class="help">${lab("不足しているデータをそろえると計算できます。", "Provide the missing data to run.")}</p>` : ""}
  </div></aside>
  <section class="panel" id="pf-res"><div class="rh"><h1>${lab("結果", "Result")}</h1><span class="meta n">${lab("データをそろえて計算すると、ここに TM-001 と対照の比較が出ます。", "Provide the data and run to compare TM-001 with the control here.")}</span></div></section>
 </div>`;
  if (PF.tmLast && PF.tmLast.key === tmKey(c)) tmShow(PF.tmLast);
}
// Results stay on screen only while the settings and the data they used are unchanged.
function tmKey(c) {
  const t = tmCfg(c), d = [...c.symbols, c.benchmark.symbol].map((s) => { const x = state.series[s]; return x ? s + x.date.length + x.date[x.date.length - 1] + ((state.divs[s] || {}).divs || []).length : s; });
  return JSON.stringify([c.id, t, d, state.breadth ? state.breadth.dates.length : 0]);
}
function tmRead() {
  const t = PF.tm; if (!t || !$("#tm-cap")) return;
  t.from = $("#tm-from").value; t.to = $("#tm-to").value;
  t.cap = Math.max(100, parseFloat($("#tm-cap").value) || 100000); t.cost = Math.max(0, Math.min(500, parseFloat($("#tm-cost").value) || 0));
  t.bench = $("#tm-bench").checked; tmSave();
}
function tmGo() {
  const en = I18N.lang === "en", lab = (j, e) => (en ? e : j), c = tmCard(); if (!c) return;
  tmRead();
  const t = tmCfg(c), st = tmDataStatus(c), bad = st.filter((x) => !x.ok && !x.opt);
  const fail = (msgs) => { PF.tmLast = null; $("#pf-msg").textContent = ""; $("#pf-res").innerHTML = `<div class="rh"><h1>${lab("結果", "Result")}</h1></div><div class="sample-note tmfail"><p>${lab("計算できなかったため、前の結果を消しました。", "The run failed, so the previous result was cleared.")}</p><ul>${msgs.map((m) => `<li>${esc(m)}</li>`).join("")}</ul></div>`; };
  if (bad.length || !state.breadth) return fail([...bad.map((x) => `${x.sym}: ${x.why}`), ...(state.breadth ? [] : [lab("Breadth のデータがありません", "No breadth data")])]);
  const q = st.find((x) => x.opt), useB = t.bench && q && q.ok;
  const series = {}, divs = {};
  for (const x of st) if (!x.opt || useB) { const s = state.series[x.sym]; series[x.sym] = { date: s.date, open: s.open, close: s.close }; divs[x.sym] = state.divs[x.sym].divs; }
  const r = ALLOC.run({ card: c, series, divs, breadth: state.breadth.map, from: t.from, to: t.to, cap: t.cap, costBps: t.cost, benchSym: useB ? c.benchmark.symbol : "" });
  if (!r.ok) return fail(r.errors);
  const m = (eq) => metrics(r.dates, eq, t.cap, [], true);
  PF.tmLast = { key: tmKey(c), r, t: { ...t }, mm: m(r.model.eq), mc: m(r.control.eq), mb: r.bench ? m(r.bench.eq) : null, benchNote: t.bench ? (useB ? r.benchNote : q ? q.why : "") : "", status: st, breadth: [state.breadth.dates[0], state.breadth.dates[state.breadth.dates.length - 1]], ran: todayStr() };
  renderPf(); if (innerWidth < 1000) requestAnimationFrame(() => $("#pf-res").scrollIntoView({ block: "start", behavior: "smooth" }));
}
function tmShow(x) {
  const en = I18N.lang === "en", lab = (j, e) => (en ? e : j), c = tmCard(), el = $("#pf-res"); if (!c || !el) return;
  const { r, t, mm, mc, mb } = x, sp = shortPeriod(r.dates), f = sp ? "total" : "cagr", syms = r.syms, qi = syms.indexOf("QLD");
  const row = (name, mt, s, cost, extra) => `<tr><th scope="row">${name}</th><td>${fmtUsd(mt.fin)}</td><td class="${cls(mt.total)}">${sgnPct(mt.total)}</td><td class="${cls(mt.cagr)}">${sgnPct(mt.cagr)}</td><td class="dn">${fmtPct(mt.mdd)}</td><td>${fmtNum(mt.sharpe)}</td><td>${fmtUsd(cost)}</td><td>${extra}</td></tr>`;
  const ddPt = (mm.mdd - mc.mdd) * 100, rPt = (mm[f] - mc[f]) * 100, offW = r.model.riskOffWeeks;
  const verdict = !offW ? lab("この期間は防御状態が一度もなかったため、Breadth による切り替えの効果は判定できません。", "Risk Off never occurred in this period, so the effect of the breadth switch cannot be judged.")
    : ddPt > 0.05 ? lab(`最大下落率は対照の ${fmtPct(mc.mdd)} から ${fmtPct(mm.mdd)} へ、${ddPt.toFixed(1)} ポイント浅くなりました。`, `Max drawdown was ${ddPt.toFixed(1)} points shallower: ${fmtPct(mm.mdd)} versus ${fmtPct(mc.mdd)} for the control.`)
    : lab(`最大下落率は浅くなりませんでした（TM-001 ${fmtPct(mm.mdd)}、対照 ${fmtPct(mc.mdd)}）。`, `Max drawdown did not improve (TM-001 ${fmtPct(mm.mdd)}, control ${fmtPct(mc.mdd)}).`);
  const rtxt = lab(`${sp ? "期間のリターン" : "年率リターン（CAGR）"}は ${sgnPct(mm[f])}、対照は ${sgnPct(mc[f])} で、差は ${rPt >= 0 ? "+" : "−"}${Math.abs(rPt).toFixed(1)} ポイントです。`, `${sp ? "Period return" : "CAGR"} was ${sgnPct(mm[f])} versus ${sgnPct(mc[f])} for the control: ${rPt >= 0 ? "+" : "−"}${Math.abs(rPt).toFixed(1)} points.`);
  const avgQ = r.model.avgW[qi], ctlQ = r.control.avgW[qi];
  const fetched = x.status.filter((s) => s.ok).map((s) => `${s.sym} ${s.fetched || "—"}`).join(lab("・", ", "));
  const wk = r.model.weekly, pctW = (w) => w.map((v) => Math.round(v * 100)).join("/");
  const wrows = wk.slice().reverse().map((w) => `<tr${w.skipped ? ' class="skip"' : ""}><td class="m">${w.judge || "—"}</td><td>${w.b200 == null ? lab("欠損", "missing") : w.b200.toFixed(1)}</td><td>${w.skipped ? lab("見送り", "skipped") : w.state === "risk_on" ? lab("通常", "Risk On") : lab("防御", "Risk Off")}</td><td class="m">${w.fill}</td><td>${pctW(w.before)}</td><td>${pctW(w.after)}</td>${w.amounts.map((a) => `<td>${Math.abs(a) < 0.005 ? "0" : (a < 0 ? "−" : "+") + "$" + Math.round(Math.abs(a)).toLocaleString("en-US")}</td>`).join("")}<td>$${w.cost.toFixed(2)}</td></tr>`).join("");
  const changes = tmPresetChanges(c, t, en);
  el.innerHTML = `<div class="rh"><h1 data-noi18n>${esc(L(c.name))}</h1><span class="meta n"><span class="badge wn">${lab("この端末での試算", "Estimate on this device")}</span> ${lab("モデル", "model")} ${esc(c.model)} · ${lab("仕様", "spec")} ${esc(c.spec_version)} · ${r.start} 〜 ${r.end}</span></div>
   <p class="help pfsec">${lab(`入力条件：初期資金 ${fmtUsd(t.cap)}、片道 ${t.cost} bps、端数株、配当は再投資、現金の利息・税金なし。判定は各週最終取引日の終値後、売買は翌週最初の取引日の始値。開始 ${r.start}（指定 ${t.from || "なし"}）、終了 ${r.end}（指定 ${t.to || "なし"}）、Breadth の履歴は ${r.histFrom} から。価格は分割調整済み・配当未調整（FMP）、株価の取得日 ${fetched}、Breadth ${x.breadth[0]} 〜 ${x.breadth[1]}。計算日 ${x.ran}。`, `Inputs: capital ${fmtUsd(t.cap)}, ${t.cost} bps per side, fractional shares, dividends reinvested, no cash interest or taxes. Decide after the close on each week's last trading day; trade at the next week's first open. Start ${r.start} (requested ${t.from || "none"}), end ${r.end} (requested ${t.to || "none"}); breadth history from ${r.histFrom}. Prices split-adjusted, dividend-unadjusted (FMP), fetched ${fetched}; breadth ${x.breadth[0]} to ${x.breadth[1]}. Run on ${x.ran}.`)}</p>
   ${changes.length ? `<p class="sample-note">${lab("公式プリセットから変更した条件です：", "Changed from the official preset: ")}${changes.map(esc).join(lab("、", "; "))}</p>` : ""}
   ${r.incomplete ? `<div class="sample-note tmwarn"><b>${lab("データ不完全", "Data incomplete")}</b> ${lab(`週末の Breadth が欠けていた週が ${r.missingWeeks.length} 回あり、その週は TM-001 の売買を見送りました（状態と保有数量はそのまま）：${r.missingWeeks.slice(0, 12).join("、")}${r.missingWeeks.length > 12 ? " ほか" : ""}。対照はいつもどおり毎週リバランスしているため、比較には欠損の影響があります。`, `Week-end breadth was missing in ${r.missingWeeks.length} week(s), so TM-001 skipped those rebalances (state and holdings kept): ${r.missingWeeks.slice(0, 12).join(", ")}${r.missingWeeks.length > 12 ? " and more" : ""}. The control still rebalanced every week, so the comparison is affected.`)}</div>` : ""}
   ${r.truncated.length ? `<p class="help pfsec">${r.truncated.map((z) => z.edge === "start" ? lab(`${esc(z.sym)} のデータが ${z.date} からのため、開始を切り詰めました。`, `Start limited by ${esc(z.sym)}, whose data begins ${z.date}.`) : lab(`${esc(z.sym === "breadth" ? "Breadth" : z.sym)} のデータが ${z.date} までのため、終了を切り詰めました。`, `End limited by ${esc(z.sym === "breadth" ? "breadth" : z.sym)}, whose data ends ${z.date}.`)).join(" ")}</p>` : ""}
   ${t.bench && !mb ? `<p class="help pfsec">${lab(`${esc(c.benchmark.symbol)} の買い持ちは省きました（${esc(x.benchNote || "データ不足")}）。主比較の期間は変えていません。`, `${esc(c.benchmark.symbol)} buy and hold was left out (${esc(x.benchNote || "data missing")}). The main period is unchanged.`)}</p>` : ""}
   <div class="pfsec"><div class="cverdict tmverdict"><span>${verdict}</span></div><p>${rtxt} ${lab(`平均の QLD 比率は TM-001 ${fmtPct(avgQ, 1)}、対照 ${fmtPct(ctlQ, 1)} です。下げが浅くなっても、QLD を少なく持っていただけの可能性があり、タイミングが優れていたとは言い切れません。`, `Average QLD weight: TM-001 ${fmtPct(avgQ, 1)}, control ${fmtPct(ctlQ, 1)}. A shallower drawdown may only reflect holding less QLD; it does not prove the timing adds value.`)}</p></div>
   <div class="pfsec"><div class="tbox"><table class="yr tmcmp"><thead><tr><th scope="col">${lab("系列", "Series")}</th><th scope="col">${lab("最終評価額", "Final value")}</th><th scope="col">${lab("総リターン", "Total return")}</th><th scope="col">CAGR${sp ? lab("（参考）", " (ref.)") : ""}</th><th scope="col">${lab("最大下落", "Max DD")}</th><th scope="col">${lab("シャープ", "Sharpe")}</th><th scope="col">${lab("売買コスト累計", "Total costs")}</th><th scope="col">${lab("状態変更／売買", "State changes / trades")}</th></tr></thead><tbody>
    ${row("TM-001", mm, null, r.model.costs, lab(`${r.model.changes} 回／${r.model.trades} 回（防御 ${offW} 週）`, `${r.model.changes} / ${r.model.trades} (Risk Off ${offW} wk)`))}
    ${row(esc(L(c.control.name)), mc, null, r.control.costs, lab(`—／${r.control.trades} 回`, `— / ${r.control.trades}`))}
    ${mb ? row(lab(`${esc(c.benchmark.symbol)} 買い持ち`, `${esc(c.benchmark.symbol)} buy and hold`), mb, null, r.bench.cost, lab("—／1 回", "— / 1")) : ""}
    <tr class="diff"><th scope="row">${lab("差（TM-001 − 対照）", "Difference (TM-001 − control)")}</th><td>${fmtUsd(mm.fin - mc.fin)}</td><td>${sgnPt(mm.total - mc.total)}</td><td>${sgnPt(mm.cagr - mc.cagr)}</td><td>${sgnPt(mm.mdd - mc.mdd)}</td><td>${fmtNum(mm.sharpe - mc.sharpe)}</td><td>${fmtUsd(r.model.costs - r.control.costs)}</td><td></td></tr>
   </tbody></table></div><p class="help">${lab(`${sp ? "1 年未満のため、総リターン（期間のリターン）を主に見てください。" : ""}最大下落の差がプラスなら、TM-001 のほうが浅かったことを示します。状態変更は通常と防御が入れ替わった回数、売買は実際に注文が出た週の数です。`, `${sp ? "Under one year: read the total (period) return first. " : ""}A positive max-drawdown difference means TM-001 fell less. State changes count switches between Risk On and Risk Off; trades count weeks with actual orders.`)}</p></div>
   <div class="pfsec"><h2>${lab("資産推移", "Value over time")}</h2><div class="readout" id="pf-ro"></div><div class="chart"><svg id="pf-svg" tabindex="0" role="img" aria-label="${lab("資産推移のグラフ", "Value chart")}"></svg></div></div>
   <div class="pfsec"><h2>${lab("ドローダウン", "Drawdown")}</h2><div class="readout" id="pf-ro2"></div><div class="chart"><svg id="pf-svg2" tabindex="0" role="img" aria-label="${lab("ドローダウンのグラフ", "Drawdown chart")}"></svg></div></div>
   <div class="pfsec"><h2>${lab("週ごとの記録（新しい順）", "Weekly log (newest first)")}</h2><div class="pfuse"><button type="button" class="b" data-tm-csv="daily">${lab("日々の記録を CSV で書き出す", "Export daily log (CSV)")}</button><button type="button" class="b" data-tm-csv="weekly">${lab("週ごとの記録を CSV で書き出す", "Export weekly log (CSV)")}</button></div>
    <div class="tbox tmlog"><table class="yr"><thead><tr><th scope="col">${lab("判定日", "Decided")}</th><th scope="col">b200</th><th scope="col">${lab("状態", "State")}</th><th scope="col">${lab("約定日", "Filled")}</th><th scope="col">${lab("売買前", "Before")} ${syms.join("/")}</th><th scope="col">${lab("売買後", "After")}</th>${syms.map((s) => `<th scope="col">${esc(s)} ${lab("売買額", "traded")}</th>`).join("")}<th scope="col">${lab("コスト", "Cost")}</th></tr></thead><tbody>${wrows}</tbody></table></div>
    <p class="help">${lab("比率は売買前が始値での実際の比率、売買後が目標です。最初の行は現金からの買い付けです。", "Before = actual weights at the open; after = target weights. The first row buys from cash.")}</p></div>
   <div class="pfsec"><h2>${lab("この結果の読み方", "How to read this")}</h2><ul class="tmread">${(L(c.pitfalls) || []).map((p) => `<li>${esc(p)}</li>`).join("")}<li>${lab("週の最終取引日は、データにある次の取引日との週の境目で決めています。すべての銘柄で同時に欠けている日は、休場と区別できません。", "A week's last trading day is found from the next trading day in the data. A day missing from every series at once cannot be told apart from a holiday.")}</li><li>${lab("これは人工データで確かめた計算方法による、この端末での試算です。仮説が成り立つかどうかの検証は、別の期間やデータでも確かめる必要があります。", "This is an estimate on this device, using a method checked on synthetic data. Whether the hypothesis holds needs checking on other periods and data too.")}</li></ul></div>`;
  const money = (v) => (v >= 1e6 ? "$" + (v / 1e6).toFixed(2) + "M" : "$" + (v / 1000).toFixed(v < 1e4 ? 1 : 0) + "k");
  const series = [...(mb ? [{ name: c.benchmark.symbol, v: r.bench.eq, color: "var(--ink)", dash: true }] : []), { name: lab("対照 50/50", "Control 50/50"), v: r.control.eq, color: "#E08A2B" }, { name: "TM-001", v: r.model.eq, color: "var(--pr)" }];
  const dd = (eq) => { let pk = -Infinity; return eq.map((v) => { pk = Math.max(pk, v); return v / pk - 1; }); };
  requestAnimationFrame(() => {
    if (!$("#pf-svg")) return;
    state.cursor = null;
    svgChart($("#pf-svg"), $("#pf-ro"), r.dates, series, { log: false, fmt: money });
    svgChart($("#pf-svg2"), $("#pf-ro2"), r.dates, series.map((s) => ({ ...s, v: dd(s.v) })), { zeroTop: true, fmt: (v) => fmtPct(v, 1) });
  });
}
function tmCsv(kind) {
  const x = PF.tmLast; if (!x) return;
  const r = x.r, syms = r.syms, n8 = (v) => (Math.round(v * 1e8) / 1e8).toString();
  if (kind === "daily") {
    const head = ["date", "tm001_value", "tm001_drawdown", ...syms.map((s) => "shares_" + s), "cash", ...syms.map((s) => "weight_" + s), "dividends", "cost", "control_value", "control_drawdown", ...(r.bench ? [r.bench.sym.toLowerCase() + "_bh_value"] : [])];
    const rows = r.model.daily.map((d, i) => { const cd = r.control.daily[i]; return [d.date, n8(d.equity), n8(d.dd), ...d.shares.map(n8), n8(d.cash), ...d.weights.map(n8), n8(d.dividends), n8(d.cost), n8(cd.equity), n8(cd.dd), ...(r.bench ? [n8(r.bench.eq[i])] : [])].join(","); });
    offerFile(`tm-001-daily-${r.start}-${r.end}.csv`, `# TM-001 ${tmCard().model} spec ${tmCard().spec_version}; estimate on this device; capital ${x.t.cap}; cost ${x.t.cost} bps\n` + head.join(",") + "\n" + rows.join("\n"), "text/csv");
  } else {
    const head = ["decided", "b200", "state", "skipped", "filled", "value_before", ...syms.map((s) => "before_" + s), ...syms.map((s) => "after_" + s), ...syms.map((s) => "traded_" + s), "cost"];
    const rows = r.model.weekly.map((w) => [w.judge || "", w.b200 == null ? "" : w.b200, w.state || "", w.skipped ? 1 : 0, w.fill, n8(w.V), ...w.before.map(n8), ...w.after.map(n8), ...w.amounts.map(n8), n8(w.cost)].join(","));
    offerFile(`tm-001-weekly-${r.start}-${r.end}.csv`, head.join(",") + "\n" + rows.join("\n"), "text/csv");
  }
}
$("#cards-root").addEventListener("click", (e) => {
  const b = e.target.closest("[data-tm-open]"); if (!b) return;
  PF.mode = "tm"; PF.tmCard = b.dataset.tmOpen; showView($("#t-pf")); window.scrollTo({ top: 0 });
});
$("#pf-root").addEventListener("click", (e) => {
  if (PF.mode !== "tm") return;
  const t = e.target;
  if (t.closest("[data-tm-back]")) { PF.mode = "manual"; renderPf(); return; }
  if (t.closest("#tm-run")) { tmGo(); return; }
  if (t.closest("[data-tm-preset]")) { PF.tm = null; tmSave(); renderPf(); return; }
  const cv = t.closest("[data-tm-csv]"); if (cv) tmCsv(cv.dataset.tmCsv);
});
$("#pf-root").addEventListener("change", (e) => { if (PF.mode === "tm" && e.target.closest(".tmform")) { tmRead(); renderPf(); } });

if (/[?&]debug\b/.test(location.search)) window.__lab = { state, run, vsBhNotes, benchLag, pfRun, divState, metrics, loadDividends, pfAsSymbol, cardRun, cardsLoad, CARDS, PF, pfBacktest, tmGo, tmDataStatus, renderPf, renderCards };
updateStratUI();
kpiSkeleton();
document.addEventListener("click", (e) => { if (e.target.closest("#reopen")) location.reload(); });
loadAll().catch((e) => { console.error(e); setStatus("ng", "読み込みに失敗しました"); toast(String((e && e.message) || e)); });

// optional platform features: FMP connector for fetching symbols, downloads for exports
if (window.claude && window.claude.use) {
  window.claude.use("mcp").then((m) => { if (!m) { state.mcpNote = "FMP からの取得は、このページで FMP コネクタが使えるときだけ動きます。"; renderLib(); return; } state.mcp = m; renderLib(); }).catch(() => {});
  window.claude.use("downloads").then((d) => { state.dl = d; }).catch(() => {});
  state.samplePromise = window.claude.use("sample").then((x) => { state.sample = x; if (!x) { $("#rule-log").textContent = "この表示では Claude を呼べないため、新しいルールは作れません。claude.ai のブラウザ版で開くと使えます。保存済みのルールはそのまま使えます。"; } }).catch(() => {});
} else { state.mcpNote = "FMP からの取得は、claude.ai でこのページを開き、FMP コネクタが使えるときだけ動きます。"; }
