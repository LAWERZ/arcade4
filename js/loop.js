export function loop(ms, fn) {
  let w = null, iv = null;
  try {
    w = new Worker(new URL('./tick-worker.js', import.meta.url));
    w.onmessage = () => fn();
    w.onerror = () => { w.terminate(); w = null; if (!iv) iv = setInterval(fn, ms); };
    w.postMessage(ms);
  } catch {
    iv = setInterval(fn, ms);
  }
  return () => { if (w) w.terminate(); if (iv) clearInterval(iv); w = null; iv = null; };
}

export function fixedStep(stepMs, maxCatchup, step) {
  let last = performance.now(), acc = 0;
  return () => {
    const now = performance.now();
    acc = Math.min(acc + now - last, maxCatchup);
    last = now;
    while (acc >= stepMs) { acc -= stepMs; step(); }
  };
}
