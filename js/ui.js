export function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'style') for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) e.style.setProperty(sk, sv); else e.style[sk] = sv; }
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const c of kids) if (c != null && c !== false) e.append(c);
  return e;
}

export const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function avatar(p, cls = '') {
  return el('span', { class: 'avatar ' + cls, style: { '--c': p.color }, text: (p.name || '?').trim().charAt(0).toUpperCase() || '?' });
}

export function scoreboard(players, scores, { alive, present, tags, target } = {}) {
  const box = el('div');
  const best = Math.max(0, ...players.map(p => scores[p.id] ?? 0));
  for (const p of players) {
    const gone = present && !present.has(p.id);
    const out = gone || (alive && !alive.includes(p.id));
    const sc = scores[p.id] ?? 0;
    const info = el('div', { class: 'info' },
      el('span', { class: 'nm', text: p.name }),
      gone ? el('span', { class: 'tag', text: 'parti' }) : (tags && tags[p.id] ? el('span', { class: 'tag', text: tags[p.id] }) : null));
    if (target) info.append(el('div', { class: 'pips', style: { '--c': p.color } }, ...Array.from({ length: target }, (_, i) => el('i', { class: i < sc ? 'on' : '' }))));
    box.append(el('div', { class: 'score' + (out ? ' out' : '') + (sc > 0 && sc === best ? ' lead' : '') },
      avatar(p, 'sm'), info, el('span', { class: 'pts', text: String(sc) })));
  }
  return box;
}

export function podium(players, scores) {
  const sorted = [...players].sort((a, b) => (scores[b.id] ?? 0) - (scores[a.id] ?? 0));
  return el('div', { class: 'podium' }, ...sorted.map((p, i) => el('div', { class: 'pod-row' + (i === 0 ? ' first' : '') },
    el('span', { class: 'pod-rank', text: String(i + 1) }),
    avatar(p, 'sm'),
    el('span', { class: 'nm', text: p.name }),
    el('span', { class: 'pts', text: String(scores[p.id] ?? 0) }))));
}

export function setOverlay(ov, { big = '', sub = '', color = '#fff', nodes = [], count = null } = {}) {
  ov.replaceChildren();
  if (count !== null) ov.append(el('div', { class: 'count' + (count === 'GO' ? ' go' : ''), text: String(count), style: { color } }));
  if (big) ov.append(el('div', { class: 'big-txt', text: big, style: { color } }));
  if (sub) ov.append(el('div', { class: 'sub', text: sub }));
  const real = nodes.filter(Boolean);
  if (real.length) ov.append(el('div', { class: 'panel' }, ...real));
}

export function endControls(api) {
  if (!api.isHost) return el('div', { class: 'hint wait' }, el('span', { class: 'dots' }, el('i'), el('i'), el('i')), "En attente de l'hôte");
  return el('div', { class: 'row-btns' },
    el('button', { text: 'Revanche', onclick: () => api.send({ a: 'rematch' }) }),
    el('button', { class: 'ghost', text: 'Lobby', onclick: () => api.toLobby() }));
}

export function fitCanvas(cv, wrap, aspect, scale = 1, maxW = 4096) {
  const r = wrap.getBoundingClientRect();
  let w = r.width - 16, h = r.height - 16;
  if (w / h > aspect) w = h * aspect; else h = w / aspect;
  w = Math.max(100, Math.floor(w)); h = Math.max(100, Math.floor(h));
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const k = Math.min(dpr * scale, maxW / w);
  cv.style.width = w + 'px'; cv.style.height = h + 'px';
  cv.width = Math.max(64, Math.floor(w * k)); cv.height = Math.max(64, Math.floor(h * k));
  return { w, h, k };
}

export class Quality {
  constructor(onChange) { this.scale = 1; this.low = false; this.acc = 0; this.n = 0; this.good = 0; this.prev = 0; this.onChange = onChange; }
  tick(now) {
    const dt = this.prev ? now - this.prev : 0;
    this.prev = now;
    if (!dt || document.hidden || dt > 250) return;
    this.acc += dt; this.n++;
    if (this.n < 40) return;
    const avg = this.acc / this.n;
    this.acc = 0; this.n = 0;
    this.fps = Math.round(1000 / avg);
    if (avg > 21 && this.scale > .5) { this.set(Math.max(.5, this.scale * .82)); this.good = 0; }
    else if (avg < 17.5 && this.scale < 1) { if (++this.good >= 4) { this.set(Math.min(1, this.scale * 1.15)); this.good = 0; } }
    else this.good = 0;
  }
  set(v) {
    this.scale = Math.round(v * 100) / 100;
    this.low = this.scale < .72;
    document.body.dataset.q = String(this.scale);
    this.onChange();
  }
}

export function shuffle(a) {
  const r = new Uint32Array(a.length);
  crypto.getRandomValues(r);
  for (let i = a.length - 1; i > 0; i--) {
    const j = r[i] % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function randInt(n) {
  const r = new Uint32Array(1);
  crypto.getRandomValues(r);
  return Math.floor(r[0] / 4294967296 * n);
}

export class Particles {
  constructor(max = 400) { this.p = []; this.max = max; }
  burst(x, y, color, n, speed, life = 0.7, size = 3) {
    for (let i = 0; i < n && this.p.length < this.max; i++) {
      const a = Math.random() * Math.PI * 2, s = speed * (0.3 + Math.random() * 0.7);
      this.p.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life, t: life, color, size: size * (0.5 + Math.random()) });
    }
  }
  update(dt) {
    const k = Math.exp(-3 * dt);
    for (const q of this.p) { q.x += q.vx * dt; q.y += q.vy * dt; q.vx *= k; q.vy *= k; q.t -= dt; }
    this.p = this.p.filter(q => q.t > 0);
  }
  draw(ctx) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const q of this.p) {
      ctx.globalAlpha = Math.max(0, q.t / q.life);
      ctx.fillStyle = q.color;
      ctx.fillRect(q.x - q.size / 2, q.y - q.size / 2, q.size, q.size);
    }
    ctx.restore();
  }
}

export class Shake {
  constructor() { this.a = 0; }
  add(v) { if (!reducedMotion) this.a = Math.min(18, this.a + v); }
  offset(dt) {
    this.a *= Math.exp(-8 * dt);
    if (this.a < 0.2) { this.a = 0; return [0, 0]; }
    return [(Math.random() * 2 - 1) * this.a, (Math.random() * 2 - 1) * this.a];
  }
}

export function frameDt() {
  let last = performance.now();
  return now => { const dt = Math.min(0.05, (now - last) / 1000); last = now; return dt; };
}

export function celebrate(host, colors) {
  if (reducedMotion) return;
  const cv = el('canvas', { class: 'fx-canvas' });
  host.append(cv);
  const r = host.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
  cv.width = r.width * dpr; cv.height = r.height * dpr;
  const ctx = cv.getContext('2d');
  const ps = Array.from({ length: 160 }, () => ({
    x: r.width / 2 + (Math.random() - .5) * 80, y: r.height * .45,
    vx: (Math.random() - .5) * 900, vy: -300 - Math.random() * 700,
    w: 5 + Math.random() * 7, h: 3 + Math.random() * 5, a: Math.random() * 6, va: (Math.random() - .5) * 14,
    c: colors[Math.floor(Math.random() * colors.length)],
  }));
  const t0 = performance.now();
  let last = t0;
  (function tick(now) {
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    const k = (now - t0) / 3200;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, r.width, r.height);
    for (const p of ps) {
      p.vy += 900 * dt; p.vx *= Math.exp(-1.5 * dt); p.vy *= Math.exp(-.8 * dt);
      p.x += p.vx * dt; p.y += p.vy * dt; p.a += p.va * dt;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a);
      ctx.globalAlpha = Math.max(0, 1 - k * k);
      ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2 * Math.abs(Math.cos(p.a * 2)), p.w, p.h * Math.abs(Math.cos(p.a * 2)) + .5);
      ctx.restore();
    }
    if (k < 1 && cv.isConnected) requestAnimationFrame(tick); else cv.remove();
  })(t0);
}

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

export function pill(ctx, text, x, y, color, { font = '700 13px Rajdhani, sans-serif', fg = '#05040d' } = {}) {
  ctx.save();
  ctx.font = font;
  const w = ctx.measureText(text).width + 14, h = 18;
  ctx.shadowColor = color; ctx.shadowBlur = 12;
  ctx.fillStyle = color;
  roundRect(ctx, x - w / 2, y - h / 2, w, h, 9); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 1);
  ctx.restore();
}

export function hexToRgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgba(h, a) { const [r, g, b] = hexToRgb(h); return `rgba(${r},${g},${b},${a})`; }
