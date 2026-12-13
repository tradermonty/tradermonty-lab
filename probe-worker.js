onconnect = (e) => { const p = e.ports[0]; p.onmessage = () => p.postMessage("pong"); p.start(); };
