// Tiny SharedWorker for the start-up check: does a Web Lock get granted inside a SharedWorker here?
onconnect = (e) => { const p = e.ports[0]; p.onmessage = () => navigator.locks.request("cts-probe-lock-" + Math.random(), async () => {}).then(() => p.postMessage("ok"), (er) => p.postMessage("ng " + er)); p.start(); };
