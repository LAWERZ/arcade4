let ctx = null, master = null, noiseBuf = null, muted = false;
try { muted = localStorage.getItem('arcade4-mute') === '1'; } catch {}

function ac() {
  if (!ctx) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    ctx = new C();
    master = ctx.createGain();
    master.gain.value = 0.35;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

export function unlockAudio() { ac(); }
export function isMuted() { return muted; }
export function setMuted(m) {
  muted = !!m;
  try { localStorage.setItem('arcade4-mute', muted ? '1' : '0'); } catch {}
}

function tone(f, dur, { type = 'square', vol = 0.3, to = null, delay = 0 } = {}) {
  const c = ac();
  if (!c || muted) return;
  const t = c.currentTime + delay;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + dur + 0.02);
}

function noise(dur, { vol = 0.4, freq = 1200, q = 1, type = 'lowpass', to = null, delay = 0 } = {}) {
  const c = ac();
  if (!c || muted) return;
  if (!noiseBuf) {
    noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const t = c.currentTime + delay;
  const s = c.createBufferSource();
  s.buffer = noiseBuf;
  const f = c.createBiquadFilter();
  f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(freq, t);
  if (to) f.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f); f.connect(g); g.connect(master);
  s.start(t); s.stop(t + dur + 0.02);
}

const last = {};
function throttle(key, ms) {
  const now = performance.now();
  if (last[key] && now - last[key] < ms) return false;
  last[key] = now;
  return true;
}

export const sfx = {
  count: () => tone(440, 0.12, { vol: 0.25 }),
  go: () => tone(880, 0.3, { vol: 0.3 }),
  boom: (v = 1) => { noise(0.6, { vol: 0.6 * v, freq: 900, to: 80 }); tone(120, 0.4, { type: 'sine', to: 40, vol: 0.5 * v }); },
  pickup: () => [660, 990, 1320].forEach((f, i) => tone(f, 0.1, { type: 'triangle', delay: i * 0.07 })),
  bump: p => { if (!throttle('bump', 40)) return; tone(110, 0.15, { type: 'sine', to: 50, vol: 0.2 + 0.4 * p }); noise(0.08, { vol: 0.1 + 0.3 * p, freq: 2500 }); },
  dash: () => noise(0.25, { vol: 0.35, type: 'bandpass', freq: 400, to: 3000, q: 2 }),
  fall: () => tone(600, 0.6, { type: 'sine', to: 60, vol: 0.3 }),
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.2, { type: 'triangle', delay: i * 0.1, vol: 0.3 })),
  lose: () => [392, 330, 262].forEach((f, i) => tone(f, 0.22, { type: 'triangle', delay: i * 0.12, vol: 0.25 })),
  turn: () => { tone(784, 0.1, { type: 'sine', vol: 0.35 }); tone(1175, 0.2, { type: 'sine', delay: 0.1, vol: 0.35 }); },
  blip: () => tone(1200, 0.05, { vol: 0.1 }),
  join: () => { tone(523, 0.08, { type: 'triangle' }); tone(784, 0.12, { type: 'triangle', delay: 0.08 }); },
  leave: () => { tone(523, 0.08, { type: 'triangle' }); tone(330, 0.14, { type: 'triangle', delay: 0.08 }); },
};
