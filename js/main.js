import { HostRoom, ClientRoom, CODE_RE, cleanText, MAX_PLAYERS, probeNetwork } from './net.js';
import { el, avatar } from './ui.js';
import { thumb } from './thumbs.js';
import { sfx, unlockAudio, isMuted, setMuted } from './sfx.js';
import neon from './games/neon.js';
import bumper from './games/bumper.js';
import fauxmot, { THEME_LIST, validThemes, bankCount, bankRemaining } from './games/fauxmot.js';
import fauxchiffre, { QBANK_SIZE, qbankRemaining } from './games/fauxchiffre.js';

const GAMES = [neon, bumper, fauxmot, fauxchiffre];
const $ = id => document.getElementById(id);

let room = null;
let lobby = { players: [], game: GAMES[0].id };
let server = null;
let client = null;
let lat = new Map();
let joining = null;
let creating = false;
const LINK = { direct: 'direct', nat: 'via NAT', relay: 'via relais' };
let screen = 'home';
let gameName = '';

function show(id) {
  screen = id;
  for (const s of ['home', 'lobby', 'game']) $(s).classList.toggle('hidden', s !== id);
  document.body.classList.toggle('in-game', id === 'game');
  $('btn-quit').classList.toggle('hidden', id === 'home');
  $('btn-lobby').classList.toggle('hidden', !(id === 'game' && room && room.isHost));
  disarm();
  renderBar();
}

let toastT;
function toast(msg, kind = 'err') {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast ' + kind;
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.add('hidden'), kind === 'err' ? 4500 : 2500);
}

function renderBar() {
  const parts = [];
  if (room && room.code) parts.push(room.code);
  if (screen === 'game' && gameName) parts.push(gameName);
  const me = room && !room.isHost ? lat.get(room.myId) : null;
  if (me && me.rtt != null) parts.push(`ping ${me.rtt} ms`);
  if (me && me.link) parts.push(LINK[me.link]);
  if (room && room.isHost) parts.push('hôte');
  $('bar-info').textContent = parts.join('  ·  ');
  $('btn-mute').textContent = isMuted() ? 'Son : off' : 'Son : on';
}

function getName() {
  const n = cleanText($('name').value, 16);
  if (!n) { toast('Choisis un pseudo.'); $('name').focus(); return null; }
  try { localStorage.setItem('arcade4-name', n); } catch {}
  return n;
}

function busy(b, label, cancellable = false) {
  for (const id of ['btn-create', 'btn-join', 'btn-net']) $(id).disabled = b;
  $('home-status').textContent = b ? label : '';
  $('btn-cancel').classList.toggle('hidden', !(b && cancellable));
}

async function create() {
  if (room || joining || creating) return;
  const name = getName(); if (!name) return;
  creating = true;
  busy(true, 'Préparation du réseau...');
  const h = new HostRoom(name);
  try {
    await h.open();
  } catch (e) { creating = false; busy(false); return toast(e.message); }
  creating = false;
  busy(false);
  room = h;
  h.onServerMsg = onServer;
  h.onClientMsg = (id, d) => { if (server) server.input(id, d); };
  h.onRoster = left => {
    if (left !== undefined && server) server.leave(left);
    pushLobby();
  };
  history.replaceState(null, '', '#' + h.code);
  pushLobby();
}

async function join() {
  if (room || joining || creating) return;
  const name = getName(); if (!name) return;
  const code = $('code').value.trim().toUpperCase();
  if (!CODE_RE.test(code)) { $('code').focus(); return toast('Code invalide (5 caractères).'); }
  busy(true, 'Préparation du réseau...', true);
  $('net-result').replaceChildren();
  const c = new ClientRoom(name);
  joining = c;
  c.onServerMsg = onServer;
  c.onFatal = msg => { toast(msg); leave(); };
  c.onStage = t => { if (joining === c) $('home-status').textContent = t; };
  try {
    await c.join(code);
  } catch (e) {
    if (joining !== c) return;
    joining = null;
    busy(false);
    if (e.message !== 'Annulé.') showJoinError(e.message);
    return;
  }
  if (joining !== c) { c.close(); return; }
  joining = null;
  busy(false);
  room = c;
  room.code = code;
  history.replaceState(null, '', '#' + code);
  renderLobby();
  show('lobby');
}

function showJoinError(msg) {
  const m = /^(.*?)(?: \[candidats : (.*)\])?$/.exec(msg);
  toast(m[1]);
  $('net-result').replaceChildren(el('div', { class: 'net-err' },
    el('b', { text: 'Connexion échouée' }), el('span', { text: m[1] }),
    m[2] ? el('span', { class: 'hint', text: `Chemins réseau trouvés de ton côté : ${m[2]}` }) : null,
    el('button', { class: 'ghost small', text: 'Réessayer', onclick: join })));
}

async function testNet() {
  busy(true, 'Test du réseau...');
  const box = $('net-result');
  box.replaceChildren();
  let r;
  try { r = await probeNetwork(); } catch { busy(false); return toast('Test impossible : WebRTC bloqué par le navigateur ?'); }
  busy(false);
  const row = (ok, label, detail) => el('div', { class: 'net-row ' + (ok ? 'ok' : 'ko') }, el('i'), el('span', { text: label }), el('span', { class: 'hint', text: detail }));
  box.replaceChildren(el('div', { class: 'net-box' },
    row(r.host, 'Réseau local', r.host ? 'connexion directe possible sur le même réseau' : 'aucune interface locale'),
    row(r.nat, 'Adresse publique (STUN)', r.nat ? 'traversée de NAT possible' : 'UDP bloqué ou STUN injoignable'),
    row(r.relay, 'Relais TURN', r.relay ? 'opérationnel : passe avec WARP' : (r.relayConfigured ? 'configuré mais injoignable depuis ce réseau' : 'non configuré (voir README)'))));
}

function leave() {
  stopGame();
  if (room) room.close();
  room = null;
  lobby.players = [];
  lat = new Map();
  history.replaceState(null, '', location.pathname);
  show('home');
}

function pushLobby() {
  room.broadcast({ t: 'lobby', players: room.roster(), game: lobby.game });
}

function stopGame() {
  if (server) { server.stop(); server = null; }
  if (client) { client.stop(); client = null; }
  $('stage').replaceChildren();
  gameName = '';
  document.title = 'Arcade4';
}

const THEME_KEY = 'arcade4-fm-themes';
let fmThemes = [];
try { fmThemes = validThemes(JSON.parse(localStorage.getItem(THEME_KEY) || '[]')); } catch {}
function saveThemes() { try { localStorage.setItem(THEME_KEY, JSON.stringify(fmThemes)); } catch {} }

function renderThemes() {
  $('themes').replaceChildren(...THEME_LIST.map(t => {
    const on = fmThemes.includes(t.id);
    return el('button', {
      type: 'button', class: 'chip' + (on ? ' on' : ''), 'aria-pressed': on ? 'true' : 'false', title: `${t.count} paires`,
      onclick: () => {
        fmThemes = on ? fmThemes.filter(x => x !== t.id) : validThemes([...fmThemes, t.id]);
        saveThemes(); sfx.blip(); renderThemes(); renderBank();
      },
    }, el('span', { text: t.name }), el('small', { text: String(t.count) }));
  }));
}

function renderBank() {
  const n = bankCount(fmThemes), left = bankRemaining(fmThemes);
  const scope = fmThemes.length ? `${fmThemes.length} thème${fmThemes.length > 1 ? 's' : ''}` : 'Aucun thème coché : tous les thèmes';
  $('bank-info').textContent = `${scope} · ${n.toLocaleString('fr-FR')} paires, ${left.toLocaleString('fr-FR')} jamais jouées sur cet appareil.`;
}

function readOpts() {
  return {
    pairs: $('pairs').value.slice(0, 8000), only: $('pairs-only').checked, themes: validThemes(fmThemes),
    qpairs: $('qpairs').value.slice(0, 8000), qonly: $('qpairs-only').checked,
  };
}

function startGame() {
  const g = GAMES.find(x => x.id === lobby.game);
  const players = room.roster();
  if (players.length < g.min) return toast(`${g.name} : ${g.min} joueurs minimum.`);
  room.locked = true;
  room.broadcast({ t: 'start', game: g.id, players });
  server = g.server({
    players,
    broadcast: d => room.broadcast({ t: 'g', d }),
    sendTo: (id, d) => room.sendTo(id, { t: 'g', d }),
  }, readOpts());
}

function backToLobby() {
  if (!room || !room.isHost) return;
  if (server) { server.stop(); server = null; }
  room.locked = false;
  room.broadcast({ t: 'end' });
  pushLobby();
}

function validRoster(a) {
  if (!Array.isArray(a) || a.length > MAX_PLAYERS) return null;
  const out = [];
  for (const p of a) {
    if (!p || !Number.isInteger(p.id) || p.id < 0 || p.id >= MAX_PLAYERS) return null;
    out.push({ id: p.id, name: cleanText(p.name, 20) || '?', color: /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : '#888888' });
  }
  return out;
}

function diffRoster(prev, next) {
  if (!prev.length) return;
  const ids = new Set(prev.map(p => p.id));
  const nids = new Set(next.map(p => p.id));
  for (const p of next) if (!ids.has(p.id) && p.id !== room.myId) { toast(`${p.name} a rejoint`, 'info'); sfx.join(); }
  for (const p of prev) if (!nids.has(p.id)) { toast(`${p.name} est parti`, 'info'); sfx.leave(); }
}

function onServer(m) {
  if (m.t === 'lobby') {
    const ps = validRoster(m.players);
    if (!ps) return;
    diffRoster(lobby.players, ps);
    lobby.players = ps;
    if (GAMES.some(g => g.id === m.game)) lobby.game = m.game;
    if (client) { if (client.roster) client.roster(); }
    else { renderLobby(); show('lobby'); }
  } else if (m.t === 'lat') {
    if (!Array.isArray(m.l)) return;
    lat = new Map(m.l.filter(x => Array.isArray(x) && Number.isInteger(x[0]) && (x[1] === null || Number.isFinite(x[1])))
      .map(x => [x[0], { rtt: x[1], link: Object.hasOwn(LINK, x[2]) ? x[2] : null }]));
    if (screen === 'lobby') renderPlayers();
    renderBar();
  } else if (m.t === 'start') {
    const g = GAMES.find(x => x.id === m.game);
    const ps = validRoster(m.players);
    if (!g || !ps) return;
    if (client) { client.stop(); client = null; }
    gameName = g.name;
    show('game');
    client = g.client({
      root: $('stage'),
      myId: room.myId,
      isHost: room.isHost,
      players: ps,
      present: () => new Set(lobby.players.map(p => p.id)),
      send: d => room.send(d),
      toLobby: backToLobby,
    });
  } else if (m.t === 'g') {
    if (client && m.d && typeof m.d === 'object') client.msg(m.d);
  } else if (m.t === 'end') {
    if (client) { client.stop(); client = null; }
    $('stage').replaceChildren();
    gameName = '';
    document.title = 'Arcade4';
    renderLobby();
    show('lobby');
  }
}

function pingTag(id) {
  if (room.isHost && id === 0) return null;
  if (!room.isHost && id === 0) return el('span', { class: 'tag host', text: 'hôte' });
  const e = lat.get(id), v = e && e.rtt;
  if (v == null) return el('span', { class: 'ping', text: '...' });
  const cls = v < 60 ? 'good' : v < 150 ? 'mid' : 'bad';
  return el('span', { class: 'ping ' + cls, text: `${v} ms` + (e.link ? ` · ${LINK[e.link]}` : '') });
}

function renderPlayers() {
  const items = [];
  for (let id = 0; id < MAX_PLAYERS; id++) {
    const p = lobby.players.find(x => x.id === id);
    if (!p) { items.push(el('li', { class: 'empty' }, el('span', { class: 'avatar' }), el('span', { text: 'En attente de joueur' }))); continue; }
    items.push(el('li', {},
      avatar(p),
      el('span', { class: 'nm', text: p.name }),
      p.id === room.myId ? el('span', { class: 'tag', text: 'toi' }) : null,
      room.isHost && p.id === 0 ? el('span', { class: 'tag host', text: 'hôte' }) : null,
      el('span', { class: 'grow' }),
      pingTag(p.id)));
  }
  $('players').replaceChildren(...items);
}

const thumbs = {};
function thumbOf(id) { return (thumbs[id] ||= thumb(id)); }

function renderLobby() {
  const rc = $('room-code');
  if (rc.dataset.code !== room.code) { rc.dataset.code = room.code || ''; rc.replaceChildren(...[...(room.code || '')].map(ch => el('span', { text: ch }))); }
  renderPlayers();
  const warn = room.isHost && room.ice && !room.ice.relay;
  $('net-warn').classList.toggle('hidden', !warn);
  if (warn) $('net-warn').textContent = `${room.ice.note} Les joueurs sous WARP ou sur un Wi-Fi qui isole les appareils risquent de ne pas pouvoir rejoindre.`;
  $('games').replaceChildren(...GAMES.map(g => el('div', {
    class: 'game-card' + (g.id === lobby.game ? ' sel' : '') + (room.isHost ? ' pick' : ''),
    tabindex: room.isHost ? '0' : null,
    onclick: () => { if (room.isHost) { lobby.game = g.id; sfx.blip(); pushLobby(); } },
    onkeydown: e => { if (room.isHost && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); lobby.game = g.id; pushLobby(); } },
  }, thumbOf(g.id), el('div', { class: 'gc-body' },
     el('h3', {}, el('span', { text: g.name }), el('span', { class: 'tag', text: `${g.min}-${g.max} joueurs` })),
     el('p', { text: g.desc }),
     g.id === lobby.game ? el('p', { class: 'ctrl', text: g.controls }) : null))));
  const fm = lobby.game === 'fauxmot', fc = lobby.game === 'fauxchiffre';
  $('opts').classList.toggle('hidden', !(room.isHost && (fm || fc)));
  $('opts-fm').classList.toggle('hidden', !fm);
  $('opts-fc').classList.toggle('hidden', !fc);
  if (room.isHost && fm) { if (!$('themes').childElementCount) renderThemes(); renderBank(); }
  if (room.isHost && fc) $('qbank-info').textContent = `Banque : ${QBANK_SIZE} paires de questions, ${qbankRemaining()} jamais jouées sur cet appareil.`;
  $('btn-start').classList.toggle('hidden', !room.isHost);
  $('wait').classList.toggle('hidden', room.isHost);
  const g = GAMES.find(x => x.id === lobby.game);
  const ok = lobby.players.length >= g.min;
  $('btn-start').disabled = !ok;
  $('btn-start').textContent = ok ? `Lancer ${g.name}` : `${g.name} : ${g.min} joueurs minimum`;
  renderBar();
}

let armed = null, armT;
function disarm() {
  armed = null;
  clearTimeout(armT);
  $('btn-lobby').textContent = 'Lobby';
  $('btn-quit').textContent = 'Quitter';
}
function confirmClick(btn, label, fn) {
  if (screen !== 'game' || armed === btn) { disarm(); return fn(); }
  disarm();
  armed = btn;
  btn.textContent = label;
  armT = setTimeout(disarm, 2500);
}

$('btn-create').onclick = create;
$('btn-join').onclick = join;
$('btn-cancel').onclick = () => { const j = joining; joining = null; if (j) j.cancel(); busy(false); };
$('btn-net').onclick = testNet;
$('name').addEventListener('keydown', e => { if (e.key === 'Enter') (CODE_RE.test($('code').value.trim().toUpperCase()) ? join : create)(); });
$('code').addEventListener('keydown', e => { if (e.key === 'Enter') join(); });
$('code').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
$('btn-start').onclick = startGame;
$('btn-lobby').onclick = () => confirmClick($('btn-lobby'), 'Confirmer ?', backToLobby);
$('btn-quit').onclick = () => confirmClick($('btn-quit'), 'Confirmer ?', leave);
$('btn-mute').onclick = () => { setMuted(!isMuted()); renderBar(); };
$('btn-copy').onclick = async () => {
  const url = location.origin + location.pathname + '#' + room.code;
  try { await navigator.clipboard.writeText(url); toast('Lien copié.', 'info'); } catch { toast(url, 'info'); }
};
window.addEventListener('keydown', e => {
  if (e.code === 'KeyM' && !['INPUT', 'TEXTAREA'].includes(e.target.tagName)) { setMuted(!isMuted()); renderBar(); }
});
let hud = null;
function toggleHud() {
  if (hud) { hud.stop(); hud.el.remove(); hud = null; return; }
  const box = el('div', { class: 'perf' });
  document.body.append(box);
  let frames = 0, t0 = performance.now(), worst = 0, prev = t0, raf, alive = true;
  const loop = now => {
    if (!alive) return;
    frames++; worst = Math.max(worst, now - prev); prev = now;
    if (now - t0 >= 500) {
      const fps = Math.round(frames * 1000 / (now - t0));
      const me = room && !room.isHost ? lat.get(room.myId) : null;
      const q = Math.round(parseFloat(document.body.dataset.q || '1') * 100);
      const parts = [`${fps} FPS`, `pire ${Math.round(worst)} ms`];
      if (room && room.isHost) parts.push('hôte'); else if (me && me.rtt != null) parts.push(`ping ${me.rtt} ms`);
      if (me && me.link) parts.push(LINK[me.link]);
      parts.push(`qualité ${q}%`);
      box.textContent = parts.join('  ·  ');
      box.classList.toggle('bad', fps < 45);
      frames = 0; worst = 0; t0 = now;
    }
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  hud = { el: box, stop: () => { alive = false; cancelAnimationFrame(raf); } };
}
window.addEventListener('keydown', e => { if (e.code === 'F3') { e.preventDefault(); toggleHud(); } });
if (new URLSearchParams(location.search).has('debug')) toggleHud();

const unlock = () => unlockAudio();
window.addEventListener('pointerdown', unlock, { once: true });
window.addEventListener('keydown', unlock, { once: true });

try { $('name').value = localStorage.getItem('arcade4-name') || ''; } catch {}
$('themes-all').addEventListener('click', () => { fmThemes = THEME_LIST.map(t => t.id); saveThemes(); renderThemes(); renderBank(); });
$('themes-none').addEventListener('click', () => { fmThemes = []; saveThemes(); renderThemes(); renderBank(); });
const h = location.hash.slice(1).toUpperCase();
if (CODE_RE.test(h)) { $('code').value = h; $('btn-join').classList.add('primary'); }
window.addEventListener('beforeunload', () => { if (room) room.close(); });
if (document.fonts) for (const f of ['900 20px Orbitron', '700 20px Orbitron', '600 16px Rajdhani', '700 16px Rajdhani']) document.fonts.load(f).catch(() => {});
show('home');
($('name').value ? (CODE_RE.test(h) ? $('btn-join') : $('btn-create')) : $('name')).focus();
