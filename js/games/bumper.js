import { el, scoreboard, podium, setOverlay, endControls, fitCanvas, Particles, Shake, frameDt, celebrate, pill, rgba, Quality } from '../ui.js';
import { loop, fixedStep } from '../loop.js';
import { sfx } from '../sfx.js';

const HZ = 60, DT = 1 / HZ, SEND_EVERY = 1, TARGET = 5;
const R0 = 320, RMIN = 110, SHRINK_DELAY = 6, SHRINK_TIME = 40, SD_TIME = 20;
const PR = 24, ACC = 1100, DRAG = 2.0, DASH = 650, DASH_CD = 1.6, DASH_T = 0.25, REST = 1.3, KICK = 120, FALL = 0.5;
const VIEW = 380;

function radiusAt(t) {
  if (t <= SHRINK_DELAY) return R0;
  const t1 = t - SHRINK_DELAY;
  if (t1 <= SHRINK_TIME) return R0 - (R0 - RMIN) * (t1 / SHRINK_TIME);
  return Math.max(0, RMIN * (1 - (t1 - SHRINK_TIME) / SD_TIME));
}

function server(api) {
  const players = api.players;
  const scores = Object.fromEntries(players.map(p => [p.id, 0]));
  const gone = new Set();
  let bs, phase, timer, t, R, stepN = 0, shown = -1, round = 0, hits = [];

  function reset() {
    round++;
    const act = players.filter(p => !gone.has(p.id));
    bs = act.map((p, i) => {
      const a = (i / act.length) * Math.PI * 2 + Math.PI / 4;
      return { id: p.id, x: Math.cos(a) * R0 * 0.6, y: Math.sin(a) * R0 * 0.6, vx: 0, vy: 0, ix: 0, iy: 0, dashQ: false, cd: 0, dash: 0, fall: 0, alive: true };
    });
    phase = 'count'; timer = 3; t = 0; R = R0; shown = -1; hits = [];
    api.broadcast({ k: 'reset', scores, round });
    snap();
  }

  function snap() {
    const m = {
      k: 's', r: Math.round(R * 10) / 10,
      p: bs.map(b => [b.id, Math.round(b.x), Math.round(b.y), b.alive ? 1 : 0, Math.round(b.fall / FALL * 100) / 100, Math.round((1 - b.cd / DASH_CD) * 100) / 100, b.dash > 0 ? 1 : 0]),
    };
    if (hits.length) { m.h = hits.slice(0, 8); hits = []; }
    api.broadcast(m);
  }

  function physics() {
    t += DT;
    R = radiusAt(t);
    const act = bs.filter(b => b.alive && !b.fall);
    for (const b of act) {
      b.vx += b.ix * ACC * DT; b.vy += b.iy * ACC * DT;
      if (b.cd > 0) b.cd = Math.max(0, b.cd - DT);
      if (b.dash > 0) b.dash = Math.max(0, b.dash - DT);
      if (b.dashQ && b.cd === 0) {
        let dx = b.ix, dy = b.iy;
        if (!dx && !dy) { const s = Math.hypot(b.vx, b.vy); if (s > 1) { dx = b.vx / s; dy = b.vy / s; } }
        if (dx || dy) { b.vx += dx * DASH; b.vy += dy * DASH; b.cd = DASH_CD; b.dash = DASH_T; }
      }
      b.dashQ = false;
    }
    const drag = Math.exp(-DRAG * DT);
    for (const b of bs) {
      if (!b.alive) continue;
      b.vx *= drag; b.vy *= drag;
      b.x += b.vx * DT; b.y += b.vy * DT;
    }
    for (let i = 0; i < act.length; i++) for (let j = i + 1; j < act.length; j++) {
      const a = act[i], c = act[j];
      let dx = c.x - a.x, dy = c.y - a.y, d = Math.hypot(dx, dy);
      if (d >= PR * 2) continue;
      if (d < 1e-3) { dx = 1; dy = 0; d = 1; }
      const nx = dx / d, ny = dy / d, ov = PR * 2 - d;
      a.x -= nx * ov / 2; a.y -= ny * ov / 2; c.x += nx * ov / 2; c.y += ny * ov / 2;
      const vn = (c.vx - a.vx) * nx + (c.vy - a.vy) * ny;
      if (vn >= 0) continue;
      const ma = a.dash > 0 ? 2.5 : 1, mc = c.dash > 0 ? 2.5 : 1;
      const jimp = (-(1 + REST) * vn + KICK) / (1 / ma + 1 / mc);
      a.vx -= jimp / ma * nx; a.vy -= jimp / ma * ny;
      c.vx += jimp / mc * nx; c.vy += jimp / mc * ny;
      hits.push([Math.round(a.x + nx * PR), Math.round(a.y + ny * PR), Math.round(Math.min(1, -vn / 900) * 100) / 100, a.id, c.id]);
    }
    for (const b of bs) {
      if (!b.alive) continue;
      if (b.fall) { b.fall += DT; if (b.fall >= FALL) { b.alive = false; b.fall = 0; } }
      else if (Math.hypot(b.x, b.y) >= R) b.fall = DT;
    }
  }

  function step() {
    stepN++;
    if (phase === 'count') {
      timer -= DT;
      const n = Math.max(0, Math.ceil(timer));
      if (n !== shown) { shown = n; api.broadcast({ k: 'count', n }); }
      if (timer <= 0) phase = 'run';
      return;
    }
    if (phase === 'over') { timer -= DT; if (timer <= 0) reset(); return; }
    if (phase !== 'run') return;
    physics();
    if (stepN % SEND_EVERY === 0) snap();
    const al = bs.filter(b => b.alive);
    if (al.length <= (bs.length > 1 ? 1 : 0)) {
      snap();
      const w = al.length === 1 && bs.length > 1 ? al[0].id : -1;
      if (w >= 0) scores[w]++;
      const champ = w >= 0 && scores[w] >= TARGET;
      phase = champ ? 'match' : 'over'; timer = 3;
      api.broadcast({ k: champ ? 'match' : 'over', w, scores });
    }
  }

  const stopLoop = loop(1000 / HZ / 2, fixedStep(1000 / HZ, 250, step));
  reset();

  return {
    input(id, d) {
      if (!d || typeof d !== 'object') return;
      if (d.a === 'rematch' && id === 0 && phase === 'match') { for (const k in scores) scores[k] = 0; round = 0; return reset(); }
      const b = bs.find(x => x.id === id);
      if (!b) return;
      let x = Number(d.x), y = Number(d.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      x = Math.max(-1, Math.min(1, x)); y = Math.max(-1, Math.min(1, y));
      const l = Math.hypot(x, y);
      if (l > 1) { x /= l; y /= l; }
      b.ix = x; b.iy = y;
      if (d.dash === 1 && phase === 'run') b.dashQ = true;
    },
    leave(id) {
      gone.add(id);
      const b = bs.find(x => x.id === id);
      if (b) b.alive = false;
    },
    stop() { stopLoop(); },
  };
}

function makeVoid() {
  const N = 1024, c = document.createElement('canvas');
  c.width = c.height = N;
  const b = c.getContext('2d');
  b.fillStyle = '#04030c'; b.fillRect(0, 0, N, N);
  for (const [x, y, r, col, a] of [[.25, .3, .45, '#7a2bff', .35], [.8, .75, .5, '#ff2bd6', .28], [.7, .2, .35, '#00b8ff', .22], [.2, .85, .4, '#2b3bff', .25]]) {
    const g = b.createRadialGradient(x * N, y * N, 0, x * N, y * N, r * N);
    g.addColorStop(0, rgba(col, a)); g.addColorStop(1, rgba(col, 0));
    b.fillStyle = g; b.fillRect(0, 0, N, N);
  }
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 420; i++) {
    const x = rnd() * N, y = rnd() * N, r = rnd() < .9 ? rnd() * 1.1 + .3 : rnd() * 2 + 1;
    b.fillStyle = `rgba(${200 + rnd() * 55},${200 + rnd() * 55},255,${.3 + rnd() * .7})`;
    b.beginPath(); b.arc(x, y, r, 0, Math.PI * 2); b.fill();
  }
  const v = b.createRadialGradient(N / 2, N / 2, N * .3, N / 2, N / 2, N * .72);
  v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.55)');
  b.fillStyle = v; b.fillRect(0, 0, N, N);
  return c;
}

function makeHex() {
  const w = 52, h = 90, c = document.createElement('canvas');
  c.width = w; c.height = h;
  const b = c.getContext('2d');
  b.strokeStyle = 'rgba(160,140,255,.16)'; b.lineWidth = 1.5;
  const hex = (cx, cy, r) => { b.beginPath(); for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + i * Math.PI / 3; b.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); } b.closePath(); b.stroke(); };
  hex(0, 0, 30); hex(w, 0, 30); hex(w / 2, h / 2, 30); hex(0, h, 30); hex(w, h, 30);
  return c;
}

const PLAT_PAD = 40, PLAT_D = 22;

function makePlatform(sc, sd) {
  const R = R0, size = Math.ceil((R + PLAT_PAD) * 2 * sc);
  const c = document.createElement('canvas');
  c.width = size; c.height = size + Math.ceil(PLAT_D * sc);
  const x = c.getContext('2d');
  x.setTransform(sc, 0, 0, sc, size / 2, size / 2);
  const side = x.createLinearGradient(0, -R, 0, R + PLAT_D);
  side.addColorStop(0, '#0a0718'); side.addColorStop(1, sd ? '#3a1030' : '#1d1645');
  x.fillStyle = side;
  x.beginPath(); x.arc(0, PLAT_D, R, 0, Math.PI * 2); x.fill();
  x.fillRect(-R, 0, R * 2, PLAT_D);
  const top = x.createRadialGradient(-R * .2, -R * .3, R * .05, 0, 0, R);
  top.addColorStop(0, sd ? '#3a1638' : '#2e2570'); top.addColorStop(.7, sd ? '#200c26' : '#1a1446'); top.addColorStop(1, '#100c2c');
  x.fillStyle = top;
  x.beginPath(); x.arc(0, 0, R, 0, Math.PI * 2); x.fill();
  x.save();
  x.beginPath(); x.arc(0, 0, R, 0, Math.PI * 2); x.clip();
  x.fillStyle = x.createPattern(makeHex(), 'repeat'); x.globalAlpha = .9; x.fillRect(-R, -R, R * 2, R * 2);
  x.globalAlpha = 1;
  x.strokeStyle = 'rgba(255,255,255,.05)'; x.lineWidth = 2;
  for (let rr = 60; rr < R; rr += 60) { x.beginPath(); x.arc(0, 0, rr, 0, Math.PI * 2); x.stroke(); }
  x.font = `900 ${R * .5}px Orbitron, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillStyle = 'rgba(255,255,255,.04)'; x.fillText('4', 0, 4);
  const sheen = x.createLinearGradient(-R, -R, R, R);
  sheen.addColorStop(0, 'rgba(255,255,255,.07)'); sheen.addColorStop(.4, 'rgba(255,255,255,0)');
  x.fillStyle = sheen; x.fillRect(-R, -R, R * 2, R * 2);
  x.restore();
  return c;
}

const SPR_PAD = 22;

function makePuck(p, sc) {
  const r = PR, size = Math.ceil((r + SPR_PAD) * 2 * sc);
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  x.setTransform(sc, 0, 0, sc, size / 2, size / 2);
  const col = p.color;
  const halo = x.createRadialGradient(0, 0, r * .6, 0, 0, r + SPR_PAD);
  halo.addColorStop(0, rgba(col, .55)); halo.addColorStop(1, rgba(col, 0));
  x.fillStyle = halo; x.beginPath(); x.arc(0, 0, r + SPR_PAD, 0, Math.PI * 2); x.fill();
  const body = x.createRadialGradient(-r * .35, -r * .45, r * .05, 0, 0, r);
  body.addColorStop(0, '#ffffff'); body.addColorStop(.28, col); body.addColorStop(1, col);
  x.fillStyle = body; x.beginPath(); x.arc(0, 0, r, 0, Math.PI * 2); x.fill();
  const shade = x.createRadialGradient(-r * .2, -r * .25, r * .4, 0, 0, r);
  shade.addColorStop(0, 'rgba(0,0,0,0)'); shade.addColorStop(1, 'rgba(0,0,0,.55)');
  x.fillStyle = shade; x.beginPath(); x.arc(0, 0, r, 0, Math.PI * 2); x.fill();
  x.strokeStyle = 'rgba(0,0,0,.45)'; x.lineWidth = 4; x.beginPath(); x.arc(0, 0, r - 3, 0, Math.PI * 2); x.stroke();
  x.strokeStyle = 'rgba(255,255,255,.55)'; x.lineWidth = 1.5; x.beginPath(); x.arc(0, 0, r - .5, 0, Math.PI * 2); x.stroke();
  x.fillStyle = 'rgba(5,4,13,.55)'; x.font = `900 ${r * .8}px Orbitron, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText((p.name || '?').charAt(0).toUpperCase(), 0, 2);
  x.fillStyle = 'rgba(255,255,255,.7)';
  x.beginPath(); x.ellipse(-r * .38, -r * .48, r * .3, r * .14, -.6, 0, Math.PI * 2); x.fill();
  return c;
}

function makeShadow(sc) {
  const w = Math.ceil((PR * 2.4) * sc), h = Math.ceil(PR * 2 * sc);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
  g.addColorStop(0, 'rgba(0,0,0,.55)'); g.addColorStop(.7, 'rgba(0,0,0,.35)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g; x.setTransform(1, 0, 0, h / w, 0, 0); x.beginPath(); x.arc(w / 2, w / 2, w / 2, 0, Math.PI * 2); x.fill();
  return c;
}

function makeVignette(n, col) {
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const x = c.getContext('2d');
  const v = x.createRadialGradient(n / 2, n / 2, n * .3, n / 2, n / 2, n * .75);
  v.addColorStop(0, rgba(col, 0)); v.addColorStop(1, rgba(col, .35));
  x.fillStyle = v; x.fillRect(0, 0, n, n);
  return c;
}

function client(api) {
  const { players, myId } = api;
  const byId = Object.fromEntries(players.map(p => [p.id, p]));
  let scores = {}, alive = players.map(p => p.id), round = 1, counting = false;
  let buf = [], lastPs = new Map(), waves = [], hitT = new Map(), trails = new Map(), spin = new Map();
  let jitter = 8, lastArr = 0, delay = 45;
  const meView = { x: null, y: null };
  const parts = new Particles(500), shake = new Shake(), dtOf = frameDt();
  const voidBg = makeVoid();
  let cache = null;

  const cv = el('canvas');
  const ov = el('div', { class: 'overlay' });
  const wrap = el('div', { class: 'cv-wrap' }, cv, ov);
  const side = el('div', { class: 'side' });
  api.root.replaceChildren(wrap, side);
  const ctx = cv.getContext('2d', { alpha: false });
  let dims = { w: 0 };
  const quality = new Quality(() => resize());
  function resize() { dims = fitCanvas(cv, wrap, 1, quality.scale, 1000); cache = null; }
  const ro = new ResizeObserver(resize);
  ro.observe(wrap);

  function buildCache() {
    const W = cv.width, sc = W / (VIEW * 2);
    cache = {
      W, sc,
      plat: [makePlatform(sc, false), makePlatform(sc, true)],
      pucks: Object.fromEntries(players.map(p => [p.id, makePuck(p, sc)])),
      shadow: makeShadow(sc),
      red: makeVignette(Math.max(64, Math.round(W / 2)), '#ff0028'),
      void: (() => { const c = document.createElement('canvas'); c.width = c.height = Math.ceil(W * 1.12); c.getContext('2d').drawImage(voidBg, 0, 0, c.width, c.height); return c; })(),
    };
  }

  function renderSide() {
    side.replaceChildren(
      el('div', { class: 'label', text: `Manche ${round}` }),
      scoreboard(players, scores, { alive, present: api.present(), tags: { [myId]: 'toi' }, target: TARGET }),
      el('div', { class: 'label', text: 'Commandes' }),
      el('div', { class: 'keys' }, el('kbd', { text: 'ZQSD' }), ' / ', el('kbd', { text: 'Flèches' }), ' bouger'),
      el('div', { class: 'keys' }, el('kbd', { text: 'Espace' }), ' dash : plus lourd, plus fort'),
      el('div', { class: 'keys', text: "Mobile : joystick à gauche, tap à droite. L'arène rétrécit, puis mort subite." }));
  }
  renderSide();

  const fin = v => Number.isFinite(v);

  function msg(d) {
    const now = performance.now();
    if (d.k === 's') {
      if (!fin(d.r) || !Array.isArray(d.p)) return;
      if (lastArr) {
        const gap = now - lastArr;
        jitter += (Math.abs(gap - 1000 / HZ * SEND_EVERY) - jitter) * .1;
        delay = Math.max(28, Math.min(120, 1000 / HZ * SEND_EVERY * 1.5 + jitter * 2.5));
      }
      lastArr = now;
      const ps = new Map();
      for (const p of d.p) {
        if (!Array.isArray(p) || !byId[p[0]] || !fin(p[1]) || !fin(p[2])) continue;
        ps.set(p[0], { x: p[1], y: p[2], alive: !!p[3], fall: fin(p[4]) ? p[4] : 0, cd: fin(p[5]) ? p[5] : 1, dash: !!p[6] });
      }
      for (const [id, p] of ps) {
        const o = lastPs.get(id);
        if (o && !o.fall && p.fall > 0) { sfx.fall(); spin.set(id, (Math.random() < .5 ? -1 : 1) * (6 + Math.random() * 6)); if (id === myId) shake.add(6); }
        if (o && !o.dash && p.dash && id !== myId) sfx.dash();
        if (o && !o.dash && p.dash) parts.burst(p.x, p.y, byId[id].color, 16, 220, .35, 4);
      }
      lastPs = ps;
      if (Array.isArray(d.h)) for (const h of d.h.slice(0, 8)) {
        if (!Array.isArray(h) || !fin(h[0]) || !fin(h[1]) || !fin(h[2])) continue;
        const pw = Math.max(0, Math.min(1, h[2]));
        parts.burst(h[0], h[1], '#ffffff', 10 + Math.round(pw * 26), 240 + pw * 380, .45, 4);
        for (const id of [h[3], h[4]]) if (byId[id]) { parts.burst(h[0], h[1], byId[id].color, 8, 200, .55, 4); hitT.set(id, now); }
        waves.push({ x: h[0], y: h[1], t: now, r: 30 + pw * 60, w: 3 + pw * 6 });
        sfx.bump(pw);
        if (h[3] === myId || h[4] === myId) shake.add(3 + pw * 10);
      }
      buf.push({ t: now, r: d.r, ps });
      if (buf.length > 60) buf.shift();
      const na = [...ps].filter(([, v]) => v.alive).map(([id]) => id);
      if (na.length !== alive.length) { alive = na; renderSide(); }
    } else if (d.k === 'reset') {
      buf = []; lastPs = new Map(); parts.p = []; waves = []; trails = new Map(); spin = new Map(); lastArr = 0; meView.x = null;
      if (d.scores && typeof d.scores === 'object') scores = d.scores;
      if (Number.isInteger(d.round)) round = d.round;
      alive = players.map(p => p.id).filter(id => api.present().has(id));
      counting = true;
      renderSide(); setOverlay(ov);
      lastSent = ''; push(false);
    } else if (d.k === 'count') {
      const me = byId[myId];
      if (d.n > 0) { counting = true; sfx.count(); setOverlay(ov, { count: d.n, sub: 'Pousse-les dans le vide', color: me ? me.color : '#fff' }); }
      else { counting = false; sfx.go(); setOverlay(ov, { count: 'GO' }); setTimeout(() => { if (!counting && ov.querySelector('.count.go')) setOverlay(ov); }, 700); }
    } else if (d.k === 'over' || d.k === 'match') {
      if (d.scores && typeof d.scores === 'object') scores = d.scores;
      renderSide();
      const w = byId[d.w];
      if (d.k === 'over') {
        if (d.w === myId) sfx.win(); else sfx.blip();
        setOverlay(ov, { big: w ? w.name : 'ÉGALITÉ', sub: w ? 'remporte la manche' : 'personne ne survit', color: w ? w.color : '#9a93c4' });
      } else {
        if (d.w === myId) sfx.win(); else sfx.lose();
        setOverlay(ov, { big: w ? w.name : '?', sub: 'champion de l\'arène', color: w ? w.color : '#fff', nodes: [podium(players, scores), endControls(api)] });
        celebrate(wrap, w ? [w.color, '#ffffff', '#ffe600'] : ['#fff']);
      }
    }
  }

  function sample(now) {
    if (!buf.length) return null;
    const rt = now - delay;
    let i = buf.length - 1;
    while (i > 0 && buf[i - 1].t > rt) i--;
    const b = buf[i], a = buf[i - 1];
    let out;
    if (!a || rt >= b.t || rt <= a.t) {
      const s = !a || rt >= b.t ? b : a;
      out = { r: s.r, ps: new Map([...s.ps].map(([id, p]) => [id, { ...p, vx: 0, vy: 0 }])) };
    } else {
      const k = (rt - a.t) / (b.t - a.t), span = Math.max(1, b.t - a.t) / 1000;
      const ps = new Map();
      for (const [id, pb] of b.ps) {
        const pa = a.ps.get(id) || pb;
        ps.set(id, { ...pb, x: pa.x + (pb.x - pa.x) * k, y: pa.y + (pb.y - pa.y) * k, fall: pa.fall + (pb.fall - pa.fall) * k, vx: (pb.x - pa.x) / span, vy: (pb.y - pa.y) / span });
      }
      out = { r: a.r + (b.r - a.r) * k, ps };
    }
    const L = buf[buf.length - 1], P = buf[buf.length - 2], me = L.ps.get(myId), mp = P && P.ps.get(myId);
    if (me && out.ps.has(myId)) {
      const span = P ? Math.max(1, L.t - P.t) / 1000 : 1;
      const vx = mp ? (me.x - mp.x) / span : 0, vy = mp ? (me.y - mp.y) / span : 0;
      const age = Math.min(.05, (now - L.t) / 1000);
      const tx = me.x + vx * age, ty = me.y + vy * age;
      if (meView.x === null || me.fall || Math.hypot(tx - meView.x, ty - meView.y) > 80) { meView.x = tx; meView.y = ty; }
      else { meView.x += (tx - meView.x) * .55; meView.y += (ty - meView.y) * .55; }
      out.ps.set(myId, { ...me, x: meView.x, y: meView.y, vx, vy });
    }
    return out;
  }

  function rim(R, now) {
    const sd = R < RMIN - .5, shrinking = R < R0 - 1;
    const edge = sd ? '#ff3b5c' : shrinking ? '#ff2bd6' : '#00f0ff';
    const pulse = sd ? .5 + .5 * Math.sin(now / 90) : 0;
    if (shrinking) {
      ctx.strokeStyle = rgba(edge, .14 + .1 * Math.sin(now / 120)); ctx.lineWidth = 30;
      ctx.beginPath(); ctx.arc(0, 0, Math.max(1, R - 15), 0, Math.PI * 2); ctx.stroke();
    }
    ctx.strokeStyle = rgba(edge, .12 + .1 * pulse); ctx.lineWidth = 18;
    ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = rgba(edge, .35); ctx.lineWidth = 9;
    ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = edge; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(0, 0, R - 1, 0, Math.PI * 2); ctx.stroke();
    const n = Math.max(10, Math.round(Math.PI * 2 * R / (quality.low ? 40 : 24)));
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2;
      const wv = Math.max(0, Math.sin(a * 3 - now / (sd ? 90 : 260)));
      ctx.fillStyle = rgba(i % 2 ? edge : '#ffffff', .25 + .75 * wv);
      const rr = 2.4 + wv * 1.6;
      ctx.fillRect(Math.cos(a) * (R + 9) - rr, Math.sin(a) * (R + 9) - rr, rr * 2, rr * 2);
    }
  }

  function puck(id, p, now) {
    const pl = byId[id], c = pl.color;
    const mine = id === myId;
    const fall = p.fall || 0;
    const ht = hitT.get(id), hk = ht ? Math.max(0, 1 - (now - ht) / 220) : 0;
    const scl = (fall ? Math.max(.04, 1 - fall) : 1) * (1 + hk * .12);
    let tr = trails.get(id);
    if (!tr) trails.set(id, tr = []);
    if (p.dash) tr.push({ x: p.x, y: p.y, t: now });
    while (tr.length && now - tr[0].t > 180) tr.shift();
    const spr = cache.pucks[id], half = PR + SPR_PAD;
    for (const q of tr) {
      const k = 1 - (now - q.t) / 180;
      ctx.globalAlpha = .3 * k;
      ctx.drawImage(spr, q.x - half * (.6 + .4 * k), q.y - half * (.6 + .4 * k), half * 2 * (.6 + .4 * k), half * 2 * (.6 + .4 * k));
    }
    ctx.globalAlpha = 1;
    if (!fall) ctx.drawImage(cache.shadow, p.x + 5 - PR * 1.2, p.y + 10 - PR, PR * 2.4, PR * 2);
    ctx.save();
    ctx.translate(p.x, p.y);
    if (fall) { ctx.rotate((spin.get(id) || 6) * fall); ctx.globalAlpha = Math.max(0, 1 - fall * .9); }
    ctx.scale(scl, scl);
    if (p.dash) { ctx.globalAlpha *= .8; ctx.drawImage(spr, -half * 1.35, -half * 1.35, half * 2.7, half * 2.7); ctx.globalAlpha = fall ? Math.max(0, 1 - fall * .9) : 1; }
    ctx.drawImage(spr, -half, -half, half * 2, half * 2);
    const speed = Math.hypot(p.vx || 0, p.vy || 0);
    if (speed > 60 && !fall) {
      const a = Math.atan2(p.vy, p.vx);
      ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(0, 0, PR - 2, a - .45, a + .45); ctx.stroke();
    }
    if (hk > 0) { ctx.fillStyle = `rgba(255,255,255,${hk * .7})`; ctx.beginPath(); ctx.arc(0, 0, PR, 0, Math.PI * 2); ctx.fill(); }
    const cdOn = p.cd >= 1;
    ctx.strokeStyle = mine ? (cdOn ? '#ffffff' : 'rgba(255,255,255,.35)') : (cdOn ? rgba(c, .45) : 'rgba(255,255,255,.12)');
    ctx.lineWidth = mine ? 3 : 2; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(0, 0, PR + (mine ? 7 : 5), -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, p.cd)); ctx.stroke();
    ctx.restore();

    if (!fall) {
      if (mine && counting) {
        const bob = Math.sin(now / 150) * 4;
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.moveTo(p.x, p.y - PR - 14 + bob); ctx.lineTo(p.x - 9, p.y - PR - 26 + bob); ctx.lineTo(p.x + 9, p.y - PR - 26 + bob); ctx.closePath(); ctx.fill();
        pill(ctx, 'TOI', p.x, p.y - PR - 40 + bob, c, { font: '900 14px Orbitron, sans-serif' });
      } else {
        ctx.globalAlpha = mine ? 1 : .85;
        ctx.font = `700 ${mine ? 15 : 13}px Rajdhani, sans-serif`; ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillText(pl.name, p.x + 1, p.y + PR + 23);
        ctx.fillStyle = mine ? '#fff' : c; ctx.fillText(pl.name, p.x, p.y + PR + 22);
        ctx.globalAlpha = 1;
      }
    }
  }

  let raf;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    quality.tick(now);
    const dt = dtOf(now);
    if (!dims.w) return;
    if (!cache || cache.W !== cv.width) buildCache();
    parts.update(dt);
    const [ox, oy] = shake.offset(dt);
    const Wc = cv.width, sc = cache.sc;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const vs = cache.void.width - Wc;
    ctx.drawImage(cache.void, -vs / 2 + Math.sin(now / 9000) * vs / 2, -vs / 2 + Math.cos(now / 11000) * vs / 2);
    ctx.setTransform(sc, 0, 0, sc, Wc / 2 + ox * sc, Wc / 2 + oy * sc);
    const s = sample(now);
    const R = s ? s.r : R0;
    if (R > .5) {
      const plat = cache.plat[R < RMIN - .5 ? 1 : 0], k = R / R0, half = (R0 + PLAT_PAD) * k;
      ctx.drawImage(plat, -half, -half, half * 2, half * 2 + PLAT_D * k);
      rim(R, now);
    }
    if (s) {
      const list = [...s.ps].filter(([, p]) => p.alive).sort((a, b) => (b[1].fall > 0) - (a[1].fall > 0) || a[1].y - b[1].y);
      for (const [id, p] of list) puck(id, p, now);
    }
    waves = waves.filter(w => now - w.t < 450);
    for (const w of waves) {
      const k = (now - w.t) / 450;
      ctx.strokeStyle = `rgba(255,255,255,${1 - k})`; ctx.lineWidth = w.w * (1 - k) + .5;
      ctx.beginPath(); ctx.arc(w.x, w.y, w.r * (1 - Math.pow(1 - k, 3)), 0, Math.PI * 2); ctx.stroke();
    }
    parts.draw(ctx);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (R < RMIN - .5 && R > .5) {
      const pulse = .5 + .5 * Math.sin(now / 140);
      ctx.globalAlpha = .55 + .45 * pulse;
      ctx.drawImage(cache.red, 0, 0, Wc, Wc);
      ctx.globalAlpha = 1;
      ctx.font = `900 ${Math.round(Wc / 20)}px Orbitron, sans-serif`; ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255,59,92,.6)'; ctx.fillText('MORT SUBITE', Wc / 2 + 2, Wc * .09 + 2);
      ctx.fillStyle = '#fff'; ctx.fillText('MORT SUBITE', Wc / 2, Wc * .09);
    }
    if (stickId !== null && origin) {
      const r = cv.getBoundingClientRect(), k = cv.width / r.width;
      const x0 = (origin[0] - r.left) * k, y0 = (origin[1] - r.top) * k;
      ctx.strokeStyle = 'rgba(255,255,255,.3)'; ctx.lineWidth = 2 * k;
      ctx.beginPath(); ctx.arc(x0, y0, 50 * k, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = 'rgba(0,240,255,.45)';
      const v = touchV || [0, 0];
      ctx.beginPath(); ctx.arc(x0 + v[0] * 50 * k, y0 + v[1] * 50 * k, 18 * k, 0, Math.PI * 2); ctx.fill();
    }
  }
  raf = requestAnimationFrame(frame);

  const held = new Set();
  let lastSent = '';
  let touchV = null, origin = null, stickId = null;
  function vec() {
    let x = 0, y = 0;
    if (held.has('L')) x -= 1;
    if (held.has('R')) x += 1;
    if (held.has('U')) y -= 1;
    if (held.has('D')) y += 1;
    if (touchV) { x = touchV[0]; y = touchV[1]; }
    const l = Math.hypot(x, y);
    return l > 1 ? [x / l, y / l] : [x, y];
  }
  function push(dash) {
    const [x, y] = vec();
    const key = `${x.toFixed(2)},${y.toFixed(2)}`;
    if (!dash && key === lastSent) return;
    lastSent = key;
    if (dash) {
      const me = lastPs.get(myId);
      if (me && me.alive && !me.fall && me.cd >= 1 && !counting) sfx.dash();
    }
    api.send(dash ? { x, y, dash: 1 } : { x, y });
  }
  const MAP = { ArrowLeft: 'L', KeyA: 'L', ArrowRight: 'R', KeyD: 'R', ArrowUp: 'U', KeyW: 'U', ArrowDown: 'D', KeyS: 'D' };
  const kd = e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') { e.preventDefault(); if (!e.repeat) push(true); return; }
    const k = MAP[e.code]; if (!k) return;
    e.preventDefault(); held.add(k); push(false);
  };
  const ku = e => { const k = MAP[e.code]; if (!k) return; held.delete(k); push(false); };
  const blur = () => { held.clear(); touchV = null; stickId = null; push(false); };
  window.addEventListener('keydown', kd);
  window.addEventListener('keyup', ku);
  window.addEventListener('blur', blur);

  const ts = e => {
    for (const t of e.changedTouches) {
      const r = cv.getBoundingClientRect();
      if (t.clientX - r.left < r.width / 2 && stickId === null) { stickId = t.identifier; origin = [t.clientX, t.clientY]; touchV = [0, 0]; }
      else push(true);
    }
  };
  const tmv = e => {
    e.preventDefault();
    for (const t of e.changedTouches) if (t.identifier === stickId) {
      touchV = [Math.max(-1, Math.min(1, (t.clientX - origin[0]) / 50)), Math.max(-1, Math.min(1, (t.clientY - origin[1]) / 50))];
      push(false);
    }
  };
  const te = e => { for (const t of e.changedTouches) if (t.identifier === stickId) { stickId = null; touchV = null; push(false); } };
  cv.addEventListener('touchstart', ts, { passive: true });
  cv.addEventListener('touchmove', tmv, { passive: false });
  cv.addEventListener('touchend', te);
  cv.addEventListener('touchcancel', te);

  return {
    msg,
    roster: renderSide,
    stop() {
      cancelAnimationFrame(raf); ro.disconnect();
      window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); window.removeEventListener('blur', blur);
    },
  };
}

export default {
  id: 'bumper', name: 'Bumper Arena', min: 1, max: 4,
  desc: 'Auto-tamponneuses sur une arène qui rétrécit. Dash pour éjecter les autres dans le vide.',
  controls: 'Flèches ou ZQSD + Espace pour dash. Mobile : joystick gauche, tap droite.',
  server, client,
};
