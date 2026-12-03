import { el, scoreboard, podium, setOverlay, endControls, fitCanvas, randInt, Particles, Shake, frameDt, celebrate, pill, rgba, hexToRgb, Quality } from '../ui.js';
import { loop, fixedStep } from '../loop.js';
import { sfx } from '../sfx.js';

const W = 96, H = 64, TPS = 15, TICK = 1000 / TPS, TARGET = 5;
const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const BOOST = 45, GHOST = 38, BOMB_R = 7, MAX_PU = 3;
const PU_KINDS = ['b', 'g', 'x'];
const PU_NAME = { b: 'BOOST', g: 'FANTÔME', x: 'BOMBE' };
const PU_COL = { b: '#ffe600', g: '#b28cff', x: '#ff5a36' };

function spawns(n) {
  return Array.from({ length: n }, (_, i) => {
    const x = Math.round(W * (i + 1) / (n + 1));
    return i % 2 === 0 ? { x, y: H - 10, d: 3 } : { x, y: 9, d: 1 };
  });
}

function bombClear(grid, cx, cy, r) {
  for (let y = Math.max(0, cy - r); y <= Math.min(H - 1, cy + r); y++)
    for (let x = Math.max(0, cx - r); x <= Math.min(W - 1, cx + r); x++)
      if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) grid[y * W + x] = 0;
}

function server(api) {
  const players = api.players;
  const scores = Object.fromEntries(players.map(p => [p.id, 0]));
  const gone = new Set();
  let grid, st, pu, phase, timer, tickN, round = 0;

  function reset() {
    round++;
    grid = new Uint8Array(W * H);
    pu = [];
    tickN = 0;
    const act = players.filter(p => !gone.has(p.id));
    const sp = spawns(act.length);
    st = act.map((p, i) => {
      const s = sp[i];
      grid[s.y * W + s.x] = p.id + 1;
      return { id: p.id, x: s.x, y: s.y, d: s.d, q: [], alive: true, boost: 0, ghost: 0 };
    });
    phase = 'count'; timer = TPS * 3;
    api.broadcast({ k: 'reset', heads: st.map(s => [s.id, s.x, s.y, s.d]), scores, round });
  }

  function fxList() { return st.map(s => [s.id, s.alive ? 1 : 0, s.boost ? 1 : 0, s.ghost ? 1 : 0]); }

  function spawnPU() {
    if (pu.length >= MAX_PU) return false;
    for (let t = 0; t < 30; t++) {
      const x = 3 + randInt(W - 6), y = 3 + randInt(H - 6);
      if (grid[y * W + x] || pu.some(p => p.x === x && p.y === y)) continue;
      if (st.some(s => s.alive && Math.abs(s.x - x) + Math.abs(s.y - y) < 6)) continue;
      pu.push({ x, y, k: PU_KINDS[randInt(3)] });
      return true;
    }
    return false;
  }

  function substep(movers, ev) {
    const next = new Map();
    for (const s of movers) {
      while (s.q.length) {
        const nd = s.q.shift();
        if (nd !== s.d && (nd + 2) % 4 !== s.d) { s.d = nd; break; }
      }
      next.set(s, [s.x + DIRS[s.d][0], s.y + DIRS[s.d][1]]);
    }
    const dead = new Set();
    for (const [s, [nx, ny]] of next) {
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) dead.add(s);
      else if (grid[ny * W + nx] && !s.ghost) dead.add(s);
      for (const [o, [ox, oy]] of next) if (o !== s && ox === nx && oy === ny) dead.add(s);
    }
    let puChanged = false;
    for (const [s, [nx, ny]] of next) {
      if (dead.has(s)) { s.alive = false; ev.push([2, s.id]); continue; }
      s.x = nx; s.y = ny;
      const mark = s.ghost ? 0 : 1;
      if (mark) grid[ny * W + nx] = s.id + 1;
      ev.push([0, s.id, nx, ny, mark]);
      const i = pu.findIndex(p => p.x === nx && p.y === ny);
      if (i >= 0) {
        const k = pu[i].k;
        pu.splice(i, 1);
        puChanged = true;
        ev.push([3, s.id, k]);
        if (k === 'b') s.boost = BOOST;
        else if (k === 'g') s.ghost = GHOST;
        else { bombClear(grid, nx, ny, BOMB_R); ev.push([1, nx, ny, BOMB_R]); }
      }
    }
    return puChanged;
  }

  function tick() {
    if (phase === 'count') {
      if (timer % TPS === 0) api.broadcast({ k: 'count', n: timer / TPS });
      if (--timer <= 0) { phase = 'run'; api.broadcast({ k: 'count', n: 0 }); }
      return;
    }
    if (phase === 'over') { if (--timer <= 0) reset(); return; }
    if (phase !== 'run') return;
    tickN++;
    const ev = [];
    const alive = () => st.filter(s => s.alive);
    let puChanged = substep(alive(), ev);
    const boosted = alive().filter(s => s.boost > 0);
    if (boosted.length) puChanged = substep(boosted, ev) || puChanged;
    for (const s of st) { if (s.boost) s.boost--; if (s.ghost) s.ghost--; }
    if (tickN % (TPS * 4) === 0) puChanged = spawnPU() || puChanged;
    const msg = { k: 't', ev, fx: fxList() };
    if (puChanged) msg.pu = pu.map(p => [p.x, p.y, p.k]);
    api.broadcast(msg);
    const al = alive();
    if (al.length <= (st.length > 1 ? 1 : 0)) {
      const w = al.length === 1 && st.length > 1 ? al[0].id : -1;
      if (w >= 0) scores[w]++;
      const champ = w >= 0 && scores[w] >= TARGET;
      phase = champ ? 'match' : 'over';
      timer = TPS * 3;
      api.broadcast({ k: champ ? 'match' : 'over', w, scores });
    }
  }

  const stopLoop = loop(TICK / 2, fixedStep(TICK, 500, tick));
  reset();

  return {
    input(id, d) {
      if (!d || typeof d !== 'object') return;
      if (d.a === 'rematch' && id === 0 && phase === 'match') {
        for (const k in scores) scores[k] = 0;
        round = 0;
        return reset();
      }
      if (!Number.isInteger(d.dir) || d.dir < 0 || d.dir > 3) return;
      const s = st.find(x => x.id === id);
      if (s && s.alive && s.q.length < 3) s.q.push(d.dir);
    },
    leave(id) {
      gone.add(id);
      const s = st.find(x => x.id === id);
      if (s && s.alive) { s.alive = false; api.broadcast({ k: 't', ev: [[2, id]], fx: fxList() }); }
    },
    stop() { stopLoop(); },
  };
}

function drawIcon(ctx, k, r) {
  ctx.save();
  ctx.fillStyle = '#fff'; ctx.strokeStyle = '#fff'; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  if (k === 'b') {
    ctx.beginPath();
    ctx.moveTo(r * .15, -r * .75); ctx.lineTo(-r * .45, r * .1); ctx.lineTo(-r * .02, r * .1);
    ctx.lineTo(-r * .2, r * .75); ctx.lineTo(r * .45, -r * .12); ctx.lineTo(r * .02, -r * .12); ctx.closePath(); ctx.fill();
  } else if (k === 'g') {
    ctx.beginPath();
    ctx.arc(0, -r * .1, r * .48, Math.PI, 0);
    ctx.lineTo(r * .48, r * .55);
    for (let i = 0; i < 3; i++) { const x0 = r * .48 - (i + 1) * r * .32; ctx.quadraticCurveTo(x0 + r * .16, r * .3, x0, r * .55); }
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#20103a';
    ctx.beginPath(); ctx.arc(-r * .17, -r * .12, r * .1, 0, Math.PI * 2); ctx.arc(r * .17, -r * .12, r * .1, 0, Math.PI * 2); ctx.fill();
  } else {
    ctx.beginPath(); ctx.arc(-r * .06, r * .12, r * .46, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = r * .14;
    ctx.beginPath(); ctx.moveTo(r * .22, -r * .22); ctx.quadraticCurveTo(r * .38, -r * .55, r * .58, -r * .5); ctx.stroke();
    ctx.fillStyle = PU_COL.b;
    ctx.beginPath(); ctx.arc(r * .62, -r * .52, r * .13, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

function drawPUVector(ctx, k, x, y, r, now, born = 0) {
  const col = PU_COL[k];
  const sp = Math.min(1, (now - born) / 350);
  const s = sp < 1 ? 1 - Math.pow(1 - sp, 3) * 1 + Math.sin(sp * Math.PI) * .25 : 1 + Math.sin(now / 220) * .06;
  ctx.save();
  ctx.translate(x, y); ctx.scale(s, s);
  const halo = ctx.createRadialGradient(0, 0, r * .4, 0, 0, r * 2.4);
  halo.addColorStop(0, rgba(col, .45)); halo.addColorStop(1, rgba(col, 0));
  ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(0, 0, r * 2.4, 0, Math.PI * 2); ctx.fill();
  ctx.rotate(now / 1400);
  ctx.beginPath(); for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); } ctx.closePath();
  const g = ctx.createLinearGradient(0, -r, 0, r);
  g.addColorStop(0, rgba(col, .55)); g.addColorStop(1, rgba(col, .15));
  ctx.fillStyle = g; ctx.fill();
  ctx.shadowColor = col; ctx.shadowBlur = 16; ctx.strokeStyle = col; ctx.lineWidth = r * .14; ctx.stroke();
  ctx.rotate(-now / 1400);
  ctx.shadowBlur = 8; ctx.shadowColor = col;
  drawIcon(ctx, k, r * .8);
  ctx.restore();
}

export function puIcon(k, size = 26) {
  const c = document.createElement('canvas');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  c.width = c.height = size * dpr;
  const ctx = c.getContext('2d');
  ctx.scale(dpr, dpr);
  drawPUVector(ctx, k, size / 2, size / 2, size * .3, 1000, 0);
  return c;
}

const puCache = new Map();
function puSprites(k, r) {
  const key = k + r;
  if (puCache.has(key)) return puCache.get(key);
  const n = Math.ceil(r * 5.2);
  const hex = document.createElement('canvas'); hex.width = hex.height = n;
  const h = hex.getContext('2d');
  const col = PU_COL[k];
  h.translate(n / 2, n / 2);
  const halo = h.createRadialGradient(0, 0, r * .4, 0, 0, r * 2.4);
  halo.addColorStop(0, rgba(col, .45)); halo.addColorStop(1, rgba(col, 0));
  h.fillStyle = halo; h.beginPath(); h.arc(0, 0, r * 2.4, 0, Math.PI * 2); h.fill();
  h.beginPath(); for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; h.lineTo(Math.cos(a) * r, Math.sin(a) * r); } h.closePath();
  const g = h.createLinearGradient(0, -r, 0, r);
  g.addColorStop(0, rgba(col, .55)); g.addColorStop(1, rgba(col, .15));
  h.fillStyle = g; h.fill();
  h.shadowColor = col; h.shadowBlur = 16; h.strokeStyle = col; h.lineWidth = r * .14; h.stroke();
  const icon = document.createElement('canvas'); icon.width = icon.height = n;
  const ic = icon.getContext('2d');
  ic.translate(n / 2, n / 2); ic.shadowBlur = 8; ic.shadowColor = col;
  drawIcon(ic, k, r * .8);
  const v = { hex, icon, n };
  puCache.set(key, v);
  return v;
}

function drawPU(ctx, k, x, y, r, now, born = 0) {
  const sp = Math.min(1, (now - born) / 350);
  const s = sp < 1 ? 1 - Math.pow(1 - sp, 3) + Math.sin(sp * Math.PI) * .25 : 1 + Math.sin(now / 220) * .06;
  const { hex, icon, n } = puSprites(k, Math.round(r));
  ctx.save();
  ctx.translate(x, y); ctx.scale(s, s);
  ctx.rotate(now / 1400);
  ctx.drawImage(hex, -n / 2, -n / 2);
  ctx.rotate(-now / 1400);
  ctx.drawImage(icon, -n / 2, -n / 2);
  ctx.restore();
}

function client(api) {
  const { players, myId } = api;
  const byId = Object.fromEntries(players.map(p => [p.id, p]));
  const S = 8, CW = W * S, CH = H * S;
  const grid = new Uint8Array(W * H);
  const heads = new Map();
  const dead = new Set();
  let segs = [], dots = [];
  let fx = new Map(), pu = [], puBorn = new Map(), scores = {}, round = 1, counting = false;
  let pending = [], waves = [], floats = [], flashA = 0, flashC = '#fff';
  let dirty = true, glowAt = 0;
  const parts = new Particles(900), shake = new Shake(), dtOf = frameDt();

  const cv = el('canvas');
  const ov = el('div', { class: 'overlay' });
  const wrap = el('div', { class: 'cv-wrap' }, cv, ov);
  const side = el('div', { class: 'side' });
  api.root.replaceChildren(wrap, side);
  const ctx = cv.getContext('2d', { alpha: false });

  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const layer = mk(CW, CH), glowA = mk(CW / 2, CH / 2), glowB = mk(CW / 4, CH / 4), bg = mk(CW, CH), comp = mk(CW, CH);
  const lctx = layer.getContext('2d'), gA = glowA.getContext('2d'), gB = glowB.getContext('2d'), cctx = comp.getContext('2d', { alpha: false });
  cctx.lineCap = 'round';

  (function paintBg() {
    const b = bg.getContext('2d');
    const g = b.createRadialGradient(CW / 2, CH * .45, 40, CW / 2, CH / 2, CW * .7);
    g.addColorStop(0, '#120c33'); g.addColorStop(.6, '#080620'); g.addColorStop(1, '#030209');
    b.fillStyle = g; b.fillRect(0, 0, CW, CH);
    b.lineWidth = 1;
    for (let x = 0; x <= W; x++) {
      b.strokeStyle = x % 8 === 0 ? 'rgba(0,240,255,.11)' : 'rgba(140,120,255,.045)';
      b.beginPath(); b.moveTo(x * S + .5, 0); b.lineTo(x * S + .5, CH); b.stroke();
    }
    for (let y = 0; y <= H; y++) {
      b.strokeStyle = y % 8 === 0 ? 'rgba(0,240,255,.11)' : 'rgba(140,120,255,.045)';
      b.beginPath(); b.moveTo(0, y * S + .5); b.lineTo(CW, y * S + .5); b.stroke();
    }
    for (let x = 0; x <= W; x += 8) for (let y = 0; y <= H; y += 8) {
      b.fillStyle = 'rgba(0,240,255,.35)'; b.fillRect(x * S - 1, y * S - 1, 3, 3);
    }
    const v = b.createRadialGradient(CW / 2, CH / 2, CH * .35, CW / 2, CH / 2, CW * .62);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.55)');
    b.fillStyle = v; b.fillRect(0, 0, CW, CH);
    b.save();
    b.shadowColor = '#00f0ff'; b.shadowBlur = 18; b.strokeStyle = 'rgba(0,240,255,.8)'; b.lineWidth = 3;
    b.strokeRect(2, 2, CW - 4, CH - 4);
    b.shadowColor = '#ff2bd6'; b.strokeStyle = '#ff2bd6'; b.lineWidth = 5;
    const L = 30;
    for (const [x, y, sx, sy] of [[3, 3, 1, 1], [CW - 3, 3, -1, 1], [3, CH - 3, 1, -1], [CW - 3, CH - 3, -1, -1]]) {
      b.beginPath(); b.moveTo(x, y + sy * L); b.lineTo(x, y); b.lineTo(x + sx * L, y); b.stroke();
    }
    b.restore();
  })();

  function rebuild(now) {
    gA.clearRect(0, 0, glowA.width, glowA.height);
    gA.filter = 'blur(4px)'; gA.drawImage(layer, 0, 0, glowA.width, glowA.height); gA.filter = 'none';
    if (!quality.low) { gB.clearRect(0, 0, glowB.width, glowB.height); gB.filter = 'blur(6px)'; gB.drawImage(layer, 0, 0, glowB.width, glowB.height); gB.filter = 'none'; }
    cctx.globalCompositeOperation = 'source-over'; cctx.globalAlpha = 1;
    cctx.drawImage(bg, 0, 0);
    cctx.globalCompositeOperation = 'lighter';
    cctx.globalAlpha = .9; cctx.drawImage(glowA, 0, 0, CW, CH);
    if (!quality.low) { cctx.globalAlpha = .8; cctx.drawImage(glowB, 0, 0, CW, CH); }
    cctx.globalAlpha = 1; cctx.globalCompositeOperation = 'source-over';
    cctx.drawImage(layer, 0, 0);
    dirty = false; glowAt = now;
  }

  const cc = (x, y) => [x * S + S / 2, y * S + S / 2];
  const own = (x, y, id) => grid[y * W + x] === id + 1;

  const prevSeg = new Map();
  function line(x0, y0, x1, y1, w, style) {
    const [ax, ay] = cc(x0, y0), [bx, by] = cc(x1, y1);
    for (const c of [lctx, cctx]) { c.strokeStyle = style; c.lineWidth = w; c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by); c.stroke(); }
  }
  const dimCol = {};
  function dim(c) {
    if (!dimCol[c]) { const [r, g, b] = hexToRgb(c); dimCol[c] = `rgb(${Math.round(r * .28 + 10 * .72)},${Math.round(g * .28 + 8 * .72)},${Math.round(b * .28 + 32 * .72)})`; }
    return dimCol[c];
  }
  function stroke(x0, y0, x1, y1, id) {
    const p = byId[id];
    lctx.lineCap = 'round';
    if (dead.has(id)) { line(x0, y0, x1, y1, S * .5, dim(p ? p.color : '#888888')); return; }
    line(x0, y0, x1, y1, S * .66, p ? p.color : '#888');
    const pv = prevSeg.get(id);
    if (pv && pv[2] === x0 && pv[3] === y0) line(pv[0], pv[1], pv[2], pv[3], S * .2, 'rgba(255,255,255,.78)');
    line(x0, y0, x1, y1, S * .2, 'rgba(255,255,255,.78)');
    prevSeg.set(id, [x0, y0, x1, y1]);
  }
  function dot(x, y, id) { stroke(x, y, x, y, id); }

  function paintSeg(sg) {
    if (!own(sg.b[0], sg.b[1], sg.id)) return;
    if (sg.a && own(sg.a[0], sg.a[1], sg.id)) stroke(sg.a[0], sg.a[1], sg.b[0], sg.b[1], sg.id);
    else dot(sg.b[0], sg.b[1], sg.id);
  }

  function repaintAll() {
    lctx.clearRect(0, 0, CW, CH);
    prevSeg.clear();
    for (const d of dots) if (own(d.b[0], d.b[1], d.id)) dot(d.b[0], d.b[1], d.id);
    for (const sg of segs) if (!sg.pending) paintSeg(sg);
    dirty = true;
    rebuild(performance.now());
  }

  let dims = { w: 0, h: 0, k: 1 };
  const quality = new Quality(() => { dims = fitCanvas(cv, wrap, W / H, quality.scale, CW * 1.25); dirty = true; });
  const ro = new ResizeObserver(() => { dims = fitCanvas(cv, wrap, W / H, quality.scale, CW * 1.25); });
  const glowSpr = {};
  function glowOf(c) {
    if (glowSpr[c]) return glowSpr[c];
    const n = S * 8, g = mk(n, n), x = g.getContext('2d');
    const gr = x.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
    gr.addColorStop(0, rgba(c, .6)); gr.addColorStop(1, rgba(c, 0));
    x.fillStyle = gr; x.fillRect(0, 0, n, n);
    return (glowSpr[c] = g);
  }
  ro.observe(wrap);

  function renderSide() {
    side.replaceChildren(
      el('div', { class: 'label', text: `Manche ${round}` }),
      scoreboard(players, scores, { alive: [...heads.keys()].filter(id => !dead.has(id)), present: api.present(), tags: { [myId]: 'toi' }, target: TARGET }),
      el('div', { class: 'label', text: 'Bonus' }),
      el('div', { class: 'legend' }, ...PU_KINDS.map(k => el('div', {}, puIcon(k), el('span', { text: { b: 'Boost : vitesse x2', g: 'Fantôme : traverse les traînées', x: 'Bombe : efface autour de toi' }[k] })))),
      el('div', { class: 'keys' }, el('kbd', { text: 'ZQSD' }), ' ou ', el('kbd', { text: 'Flèches' }), '  ·  swipe sur mobile'));
  }
  renderSide();

  const num = (v, max) => Number.isInteger(v) && v >= 0 && v < max;
  const last = h => h.path[h.path.length - 1];

  function headPos(h, now) {
    const segsN = h.path.length - 1;
    if (segsN <= 0) return h.path[0];
    const k = Math.max(0, Math.min(1, (now - h.t) / TICK)) * segsN;
    const i = Math.min(segsN - 1, Math.floor(k)), f = k - i;
    const a = h.path[i], b = h.path[i + 1];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  }

  function msg(d) {
    const now = performance.now();
    if (d.k === 'reset') {
      grid.fill(0); heads.clear(); dead.clear(); segs = []; dots = []; pu = []; puBorn = new Map();
      fx = new Map(); waves = []; floats = []; pending = []; parts.p = []; flashA = 0;
      if (Array.isArray(d.heads)) for (const h of d.heads) {
        if (!Array.isArray(h) || !byId[h[0]] || !num(h[1], W) || !num(h[2], H)) continue;
        heads.set(h[0], { path: [[h[1], h[2]]], t: 0, d: num(h[3], 4) ? h[3] : 0 });
        grid[h[2] * W + h[1]] = h[0] + 1;
        dots.push({ b: [h[1], h[2]], id: h[0] });
        fx.set(h[0], [1, 0, 0]);
      }
      if (d.scores && typeof d.scores === 'object') scores = d.scores;
      if (Number.isInteger(d.round)) round = d.round;
      counting = true;
      repaintAll(); renderSide(); setOverlay(ov);
    } else if (d.k === 'count') {
      const me = byId[myId];
      if (d.n > 0) { counting = true; sfx.count(); setOverlay(ov, { count: d.n, sub: heads.has(myId) ? 'Repère ta moto' : 'Spectateur', color: me ? me.color : '#fff' }); }
      else { counting = false; sfx.go(); setOverlay(ov, { count: 'GO' }); setTimeout(() => { if (!counting && ov.querySelector('.count.go')) setOverlay(ov); }, 700); }
    } else if (d.k === 't') {
      const paths = new Map(), news = [];
      let deaths = false;
      if (Array.isArray(d.ev)) for (const e of d.ev) {
        if (!Array.isArray(e)) continue;
        if (e[0] === 0 && byId[e[1]] && num(e[2], W) && num(e[3], H)) {
          const id = e[1];
          if (!paths.has(id)) { const h = heads.get(id); paths.set(id, [h ? last(h) : [e[2], e[3]]]); }
          const path = paths.get(id);
          const prev = path[path.length - 1];
          path.push([e[2], e[3]]);
          if (e[4]) {
            grid[e[3] * W + e[2]] = id + 1;
            const sg = { a: prev, b: [e[2], e[3]], id, pending: true };
            segs.push(sg);
            news.push({ sg, idx: path.length - 1 });
          }
        } else if (e[0] === 1 && num(e[1], W) && num(e[2], H) && num(e[3], 20)) {
          bombClear(grid, e[1], e[2], e[3]);
          repaintAll();
          const [cx, cy] = cc(e[1], e[2]);
          waves.push({ x: cx, y: cy, r: e[3] * S, t: now, c: PU_COL.x, w: 10 });
          parts.burst(cx, cy, PU_COL.x, 70, 420, .7, 5);
          parts.burst(cx, cy, '#ffe600', 30, 260, .5, 4);
          flashA = Math.max(flashA, .25); flashC = PU_COL.x;
          sfx.boom(.7); shake.add(8);
        } else if (e[0] === 2 && byId[e[1]]) {
          const id = e[1], h = heads.get(id), col = byId[id].color;
          dead.add(id); deaths = true;
          if (h) {
            const [cx, cy] = cc(...last(h));
            parts.burst(cx, cy, col, 80, 460, 1, 5);
            parts.burst(cx, cy, '#ffffff', 30, 300, .45, 3);
            waves.push({ x: cx, y: cy, r: S * 6, t: now, c: col, w: 6 });
          }
          if (id === myId) { sfx.boom(1); shake.add(16); flashA = .55; flashC = '#ffffff'; }
          else { sfx.boom(.4); shake.add(4); flashA = Math.max(flashA, .12); flashC = col; }
        } else if (e[0] === 3 && byId[e[1]] && PU_KINDS.includes(e[2])) {
          const h = heads.get(e[1]);
          const pos = h ? last(h) : [0, 0];
          floats.push({ x: pos[0], y: pos[1], text: PU_NAME[e[2]], color: PU_COL[e[2]], t: now });
          const [cx, cy] = cc(...pos);
          parts.burst(cx, cy, PU_COL[e[2]], 24, 220, .5, 3);
          if (e[1] === myId) sfx.pickup();
        }
      }
      for (const [id, path] of paths) {
        const a = path[path.length - 2], b = path[path.length - 1];
        const dd = DIRS.findIndex(([dx, dy]) => dx === b[0] - a[0] && dy === b[1] - a[1]);
        heads.set(id, { path, t: now, d: dd >= 0 ? dd : (heads.get(id) || {}).d || 0 });
        if (id === myId && dd === pred.d) pred.d = -1;
      }
      for (const n of news) {
        const steps = paths.get(n.sg.id).length - 1;
        pending.push({ sg: n.sg, at: now + (n.idx / steps) * TICK * .9 });
      }
      if (deaths) { repaintAll(); renderSide(); }
      if (Array.isArray(d.fx)) for (const f of d.fx) if (Array.isArray(f) && byId[f[0]]) fx.set(f[0], [f[1], f[2], f[3]]);
      if (Array.isArray(d.pu)) {
        pu = d.pu.filter(p => Array.isArray(p) && num(p[0], W) && num(p[1], H) && PU_KINDS.includes(p[2]));
        const nb = new Map();
        for (const p of pu) { const key = p.join(','); nb.set(key, puBorn.get(key) ?? now); }
        puBorn = nb;
      }
    } else if (d.k === 'over' || d.k === 'match') {
      if (d.scores && typeof d.scores === 'object') scores = d.scores;
      renderSide();
      const w = byId[d.w];
      if (d.k === 'over') {
        if (d.w === myId) sfx.win(); else sfx.blip();
        setOverlay(ov, { big: w ? w.name : 'ÉGALITÉ', sub: w ? 'remporte la manche' : 'personne ne survit', color: w ? w.color : '#9a93c4' });
      } else {
        if (d.w === myId) sfx.win(); else sfx.lose();
        setOverlay(ov, { big: w ? w.name : '?', sub: 'champion de la partie', color: w ? w.color : '#fff', nodes: [podium(players, scores), endControls(api)] });
        celebrate(wrap, w ? [w.color, '#ffffff', '#ffe600'] : ['#fff']);
      }
    }
  }

  function arrow(x, y, d, color, k) {
    const [dx, dy] = DIRS[d];
    ctx.save();
    ctx.translate(x + dx * S * (3 + k * 1.2), y + dy * S * (3 + k * 1.2));
    ctx.rotate(Math.atan2(dy, dx));
    ctx.shadowColor = color; ctx.shadowBlur = 14;
    ctx.fillStyle = color;
    for (let i = 0; i < 2; i++) {
      ctx.globalAlpha = 1 - i * .45;
      ctx.beginPath(); ctx.moveTo(S * 1.1 + i * S * 1.3, 0); ctx.lineTo(-S * .3 + i * S * 1.3, -S * .8); ctx.lineTo(S * .1 + i * S * 1.3, 0); ctx.lineTo(-S * .3 + i * S * 1.3, S * .8); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }

  function cycle(cx, cy, ang, p, f, mine, now) {
    const gr = S * (f[1] ? 4 : 2.8);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(glowOf(p.color), cx - gr, cy - gr, gr * 2, gr * 2);
    ctx.globalCompositeOperation = 'source-over';
    ctx.save();
    ctx.translate(cx, cy); ctx.rotate(ang);
    if (f[2]) ctx.globalAlpha = .35 + .3 * Math.sin(now / 60);
    if (f[1]) {
      ctx.strokeStyle = rgba(PU_COL.b, .8); ctx.lineWidth = 1.5;
      for (let i = -1; i <= 1; i++) { const o = (now / 20 + i * 7) % 14; ctx.beginPath(); ctx.moveTo(-S * 1.4 - o, i * S * .5); ctx.lineTo(-S * 2.6 - o, i * S * .5); ctx.stroke(); }
    }
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.moveTo(S * 1.05, 0); ctx.lineTo(S * .35, -S * .55); ctx.lineTo(-S * .8, -S * .5); ctx.lineTo(-S * .8, S * .5); ctx.lineTo(S * .35, S * .55); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.moveTo(S * .9, 0); ctx.lineTo(S * .3, -S * .28); ctx.lineTo(-S * .45, -S * .22); ctx.lineTo(-S * .45, S * .22); ctx.lineTo(S * .3, S * .28); ctx.closePath(); ctx.fill();
    if (f[2]) { ctx.setLineDash([3, 3]); ctx.strokeStyle = PU_COL.g; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(0, 0, S * 1.4, 0, Math.PI * 2); ctx.stroke(); }
    ctx.restore();
    if (mine) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 5]); ctx.lineDashOffset = -now / 40;
      ctx.beginPath(); ctx.arc(cx, cy, S * (counting ? 2.8 + .4 * Math.sin(now / 150) : 2.3), 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
  }

  let raf, emitT = 0;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    quality.tick(now);
    const dt = dtOf(now);
    if (!dims.w) return;
    if (pending.length) {
      const keep = [];
      for (const pd of pending) {
        if (pd.at <= now) { pd.sg.pending = false; paintSeg(pd.sg); dirty = true; }
        else keep.push(pd);
      }
      pending = keep;
    }
    if (dirty && now - glowAt > (quality.low ? 400 : 220)) rebuild(now);
    parts.update(dt);
    flashA *= Math.exp(-5 * dt);
    const [ox, oy] = shake.offset(dt);
    const sc = cv.width / CW;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (ox || oy) { ctx.fillStyle = '#030209'; ctx.fillRect(0, 0, cv.width, cv.height); }
    ctx.setTransform(sc, 0, 0, sc, ox * sc, oy * sc);
    ctx.drawImage(comp, 0, 0);

    for (const p of pu) drawPU(ctx, p[2], ...cc(p[0], p[1]), S * 1.05, now, puBorn.get(p.join(',')) || 0);

    const emit = now - emitT > 40;
    if (emit) emitT = now;
    for (const [id, h] of heads) {
      if (dead.has(id)) continue;
      const f = fx.get(id) || [1, 0, 0];
      const p = byId[id];
      const [hx, hy] = headPos(h, now);
      const [cx, cy] = cc(hx, hy);
      const [dx, dy] = DIRS[h.d];
      if (emit && !counting && !f[2]) {
        for (let i = 0; i < (f[1] ? 3 : 1); i++) parts.p.length < parts.max && parts.p.push({ x: cx - dx * S * .8, y: cy - dy * S * .8, vx: -dx * 60 + (Math.random() - .5) * 60, vy: -dy * 60 + (Math.random() - .5) * 60, life: .45, t: .45, color: f[1] ? PU_COL.b : p.color, size: 2 + Math.random() * 2 });
      }
      let ang = Math.atan2(dy, dx);
      if (id === myId && pred.d >= 0 && now - pred.t < 300 && pred.d !== h.d && (pred.d + 2) % 4 !== h.d) ang = Math.atan2(DIRS[pred.d][1], DIRS[pred.d][0]);
      cycle(cx, cy, ang, p, f, id === myId, now);
      if (counting) {
        arrow(cx, cy, h.d, p.color, (Math.sin(now / 160) + 1) / 2);
        const ty = h.d === 3 ? cy + S * 4.2 : cy - S * 4.2;
        pill(ctx, id === myId ? 'TOI' : p.name, cx, ty, p.color, { font: `700 ${id === myId ? 15 : 13}px Orbitron, Rajdhani, sans-serif` });
      } else if (id === myId && (f[1] || f[2])) {
        pill(ctx, f[1] ? 'BOOST' : 'FANTÔME', cx, cy - S * 3, f[1] ? PU_COL.b : PU_COL.g, { font: '700 11px Orbitron, sans-serif' });
      }
    }

    floats = floats.filter(fl => now - fl.t < 1000);
    for (const fl of floats) {
      const k = (now - fl.t) / 1000, [cx, cy] = cc(fl.x, fl.y);
      ctx.save();
      ctx.globalAlpha = 1 - k * k;
      ctx.font = `900 ${14 + 6 * (1 - k)}px Orbitron, sans-serif`; ctx.textAlign = 'center';
      ctx.fillStyle = fl.color; ctx.fillText(fl.text, cx + 1, cy - S * 2.5 - k * 30 + 2);
      ctx.fillStyle = '#fff'; ctx.fillText(fl.text, cx, cy - S * 2.5 - k * 30);
      ctx.restore();
    }

    waves = waves.filter(w => now - w.t < 600);
    for (const w of waves) {
      const k = (now - w.t) / 600, e = 1 - Math.pow(1 - k, 3);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = w.c;
      ctx.globalAlpha = (1 - k) * .35; ctx.lineWidth = (w.w * (1 - k) + 1) * 3;
      ctx.beginPath(); ctx.arc(w.x, w.y, w.r * (.2 + e), 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = 1 - k; ctx.lineWidth = w.w * (1 - k) + 1;
      ctx.stroke();
      if (k < .25) {
        const fg = ctx.createRadialGradient(w.x, w.y, 0, w.x, w.y, w.r * .8);
        fg.addColorStop(0, rgba('#ffffff', .8 * (1 - k * 4))); fg.addColorStop(1, rgba(w.c, 0));
        ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(w.x, w.y, w.r * .8, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
    parts.draw(ctx);

    if (flashA > .01) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = rgba(flashC, flashA);
      ctx.fillRect(0, 0, cv.width, cv.height);
    }
  }
  raf = requestAnimationFrame(frame);

  const pred = { d: -1, t: 0 };
  function turn(d) { pred.d = d; pred.t = performance.now(); api.send({ dir: d }); }
  const KEYS = { ArrowRight: 0, KeyD: 0, ArrowDown: 1, KeyS: 1, ArrowLeft: 2, KeyA: 2, ArrowUp: 3, KeyW: 3 };
  const onKey = e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    const d = KEYS[e.code];
    if (d === undefined) return;
    e.preventDefault();
    if (!e.repeat) turn(d);
  };
  window.addEventListener('keydown', onKey);

  let t0 = null;
  const ts = e => { const t = e.touches[0]; t0 = [t.clientX, t.clientY]; };
  const tm = e => {
    if (!t0) return;
    e.preventDefault();
    const t = e.touches[0], dx = t.clientX - t0[0], dy = t.clientY - t0[1];
    if (Math.hypot(dx, dy) < 24) return;
    turn(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 0 : 2) : (dy > 0 ? 1 : 3));
    t0 = [t.clientX, t.clientY];
  };
  cv.addEventListener('touchstart', ts, { passive: true });
  cv.addEventListener('touchmove', tm, { passive: false });

  return {
    msg,
    roster: renderSide,
    stop() { cancelAnimationFrame(raf); ro.disconnect(); window.removeEventListener('keydown', onKey); },
  };
}

export default {
  id: 'neon', name: 'Neon Lines', min: 1, max: 8,
  desc: 'Motos lumineuses. Évite les traînées, dernier survivant marque. Bonus boost / fantôme / bombe.',
  controls: 'Flèches ou ZQSD. Mobile : swipe.',
  server, client,
};
