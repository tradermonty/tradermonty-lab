// Worker used only by the storage diagnosis (loaded as a module SharedWorker, a classic SharedWorker and a dedicated Worker).
// It answers at once, then reports each check as soon as it finishes, so a hang shows which check never returned.
const step = async (send, name, fn, ms = 6000) => {
  send({ type: "start", name });
  const t = performance.now();
  try {
    const note = await Promise.race([fn(), new Promise((_, ng) => setTimeout(() => ng(new Error(`${ms / 1000} 秒で終わりませんでした`)), ms))]);
    send({ type: "row", row: { name, ok: true, note: note || "", ms: Math.round(performance.now() - t) } });
  } catch (e) { send({ type: "row", row: { name, ok: false, note: (e && (e.name ? e.name + ": " : "") + e.message) || String(e), ms: Math.round(performance.now() - t) } }); }
};
async function run(send) {
  send({ type: "hello" });
  await step(send, "Worker 内の IndexedDB", () => new Promise((ok, ng) => { const r = indexedDB.open("cts-probe-w"); r.onsuccess = () => { r.result.close(); ok(); }; r.onerror = () => ng(r.error); r.onblocked = () => ng(new Error("blocked")); }));
  await step(send, "Worker 内の OPFS（フォルダ）", async () => { await navigator.storage.getDirectory(); });
  await step(send, "Worker 内の OPFS（ファイル作成）", async () => { const d = await navigator.storage.getDirectory(); await d.getFileHandle("cts-probe-w.txt", { create: true }); });
  if (typeof DedicatedWorkerGlobalScope !== "undefined" && self instanceof DedicatedWorkerGlobalScope) await step(send, "Worker 内の OPFS（同期アクセス）", async () => { const d = await navigator.storage.getDirectory(); const h = await d.getFileHandle("cts-probe-w2.txt", { create: true }); if (!h.createSyncAccessHandle) throw new Error("createSyncAccessHandle がありません"); const a = await h.createSyncAccessHandle(); a.write(new Uint8Array([1])); a.flush(); a.close(); });
  await step(send, "Worker 内の Web Locks", () => navigator.locks.request("cts-probe-w-" + Math.random(), async () => {}));
  await step(send, "Worker 内の WebAssembly", async () => { const r = await fetch(new URL("ake/ake_wasm_bg.wasm", self.location.href.replace(/[^/]*$/, ""))); const b = await r.arrayBuffer(); await WebAssembly.compile(b); return (b.byteLength / 1048576).toFixed(1) + " MB"; }, 15000);
  send({ type: "done" });
}
self.onconnect = (e) => { const port = e.ports[0]; port.onmessage = () => run((m) => port.postMessage(m)); port.start(); };
if (typeof SharedWorkerGlobalScope === "undefined" || !(self instanceof SharedWorkerGlobalScope)) self.onmessage = () => run((m) => self.postMessage(m));
