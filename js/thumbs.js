import { roundRect } from './ui.js';

const W = 960, H = 192;

function base(ctx, top, bot) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, top); g.addColorStop(1, bot);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
}

function vignette(ctx) {
  const v = ctx.createRadialGradient(W / 2, H / 2, H * .3, W / 2, H / 2, W * .6);
  v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.7)');
  ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
}

function neonPath(ctx, pts, color, w = 9) {
  ctx.save();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.shadowColor = color; ctx.shadowBlur = 26; ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke();
  ctx.shadowBlur = 0; ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = w * .3; ctx.stroke();
  const [hx, hy] = pts[pts.length - 1];
  ctx.shadowColor = color; ctx.shadowBlur = 30; ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(hx, hy, w * .9, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function neon(ctx) {
  base(ctx, '#0a0724', '#030208');
  ctx.strokeStyle = 'rgba(0,240,255,.07)'; ctx.lineWidth = 1;
  for (let x = 0; x < W; x += 24) { ctx.beginPath(); ctx.moveTo(x + .5, 0); ctx.lineTo(x + .5, H); ctx.stroke(); }
  for (let y = 0; y < H; y += 24) { ctx.beginPath(); ctx.moveTo(0, y + .5); ctx.lineTo(W, y + .5); ctx.stroke(); }
  neonPath(ctx, [[60, 170], [60, 60], [300, 60], [300, 130], [430, 130]], '#00f0ff');
  neonPath(ctx, [[900, 20], [900, 120], [640, 120], [640, 40], [520, 40]], '#ff2bd6');
  neonPath(ctx, [[200, 192], [200, 150], [560, 150], [560, 96]], '#ffe600', 8);
  ctx.save();
  ctx.translate(760, 70); ctx.rotate(.3);
  ctx.shadowColor = '#b28cff'; ctx.shadowBlur = 24; ctx.fillStyle = '#b28cff';
  ctx.beginPath(); for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; ctx.lineTo(Math.cos(a) * 18, Math.sin(a) * 18); } ctx.closePath(); ctx.fill();
  ctx.restore();
  vignette(ctx);
}

function bumper(ctx) {
  base(ctx, '#0b0626', '#020108');
  for (let i = 0; i < 90; i++) {
    const x = (i * 197) % W, y = (i * 71) % H, r = (i % 3) * .5 + .5;
    ctx.fillStyle = `rgba(255,255,255,${.2 + (i % 5) * .12})`; ctx.fillRect(x, y, r, r);
  }
  const neb = ctx.createRadialGradient(W * .5, H * .7, 10, W * .5, H * .7, 380);
  neb.addColorStop(0, 'rgba(255,43,214,.35)'); neb.addColorStop(1, 'rgba(255,43,214,0)');
  ctx.fillStyle = neb; ctx.fillRect(0, 0, W, H);
  const cx = W / 2, cy = 112, rx = 330, ry = 70;
  ctx.fillStyle = '#120d30';
  ctx.beginPath(); ctx.ellipse(cx, cy + 16, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
  const top = ctx.createRadialGradient(cx, cy - 20, 10, cx, cy, rx);
  top.addColorStop(0, '#3a2f78'); top.addColorStop(1, '#17123a');
  ctx.fillStyle = top;
  ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
  ctx.save(); ctx.shadowColor = '#00f0ff'; ctx.shadowBlur = 20; ctx.strokeStyle = '#00f0ff'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  for (let i = 0; i < 40; i++) {
    const a = i / 40 * Math.PI * 2;
    ctx.fillStyle = i % 4 === 0 ? '#fff' : 'rgba(0,240,255,.6)';
    ctx.beginPath(); ctx.arc(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry, 2.5, 0, Math.PI * 2); ctx.fill();
  }
  const puck = (x, y, c, r = 26) => {
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.beginPath(); ctx.ellipse(x + 6, y + 10, r, r * .5, 0, 0, Math.PI * 2); ctx.fill();
    const g = ctx.createRadialGradient(x - r * .35, y - r * .45, 2, x, y, r);
    g.addColorStop(0, '#fff'); g.addColorStop(.35, c); g.addColorStop(1, '#000');
    ctx.shadowColor = c; ctx.shadowBlur = 24; ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(x, y, r, r * .78, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  };
  puck(cx - 150, cy - 4, '#00f0ff'); puck(cx + 40, cy + 18, '#ff2bd6'); puck(cx + 90, cy - 18, '#ffe600', 22);
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 14; i++) { const a = i / 14 * Math.PI * 2; ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(cx + 66 + Math.cos(a) * 10, cy + Math.sin(a) * 8); ctx.lineTo(cx + 66 + Math.cos(a) * 24, cy + Math.sin(a) * 18); ctx.stroke(); }
  ctx.restore();
  vignette(ctx);
}

function fauxmot(ctx) {
  base(ctx, '#140a30', '#05030f');
  const glow = ctx.createRadialGradient(W / 2, H, 10, W / 2, H, 420);
  glow.addColorStop(0, 'rgba(124,43,255,.4)'); glow.addColorStop(1, 'rgba(124,43,255,0)');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
  const card = (x, y, rot, c, txt, big) => {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
    ctx.shadowColor = c; ctx.shadowBlur = 26;
    const g = ctx.createLinearGradient(0, -70, 0, 70);
    g.addColorStop(0, '#24195c'); g.addColorStop(1, '#0d0a26');
    ctx.fillStyle = g; roundRect(ctx, -60, -76, 120, 152, 14); ctx.fill();
    ctx.shadowBlur = 0; ctx.strokeStyle = c; ctx.lineWidth = 3; roundRect(ctx, -60, -76, 120, 152, 14); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `900 ${big ? 64 : 24}px Orbitron, sans-serif`;
    ctx.shadowColor = c; ctx.shadowBlur = 14;
    ctx.fillText(txt, 0, 4);
    ctx.restore();
  };
  card(W / 2 - 170, 104, -.18, '#00f0ff', 'PIZZA');
  card(W / 2 + 170, 104, .18, '#00f0ff', 'PIZZA');
  card(W / 2, 96, 0, '#ff2bd6', '?', true);
  vignette(ctx);
}

function fauxchiffre(ctx) {
  base(ctx, '#0a1a33', '#05030f');
  const glow = ctx.createRadialGradient(W / 2, H, 10, W / 2, H, 420);
  glow.addColorStop(0, 'rgba(0,240,255,.3)'); glow.addColorStop(1, 'rgba(0,240,255,0)');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
  const board = (x, y, rot, c, txt, ink) => {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
    ctx.shadowColor = c; ctx.shadowBlur = 24;
    ctx.fillStyle = '#f4f6fb'; roundRect(ctx, -72, -54, 144, 108, 10); ctx.fill();
    ctx.shadowBlur = 0; ctx.strokeStyle = c; ctx.lineWidth = 4; roundRect(ctx, -72, -54, 144, 108, 10); ctx.stroke();
    ctx.fillStyle = ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '900 54px Orbitron, sans-serif';
    ctx.fillText(txt, 0, 4);
    ctx.restore();
  };
  board(W / 2 - 175, 108, -.14, '#00f0ff', '6', '#1f5bff');
  board(W / 2 + 175, 108, .14, '#00f0ff', '7', '#e23b3b');
  board(W / 2, 96, 0, '#ff2bd6', '9.5', '#10142a');
  vignette(ctx);
}

const ART = { neon, bumper, fauxmot, fauxchiffre };

export function thumb(id) {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  const draw = () => { ctx.clearRect(0, 0, W, H); (ART[id] || neon)(ctx); };
  draw();
  if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(draw);
  return cv;
}
