let iv = null;
onmessage = e => {
  const ms = Number(e.data);
  if (iv) clearInterval(iv);
  iv = Number.isFinite(ms) && ms > 0 ? setInterval(() => postMessage(0), Math.max(4, ms)) : null;
};
