import { HostRoom, ClientRoom, CODE_RE, cleanText, MAX_PLAYERS } from './net.js';
import { el, avatar } from './ui.js';
import { thumb } from './thumbs.js';
import { sfx, unlockAudio, isMuted, setMuted } from './sfx.js';
import neon from './games/neon.js';
import bumper from './games/bumper.js';
import fauxmot from './games/fauxmot.js';

const GAMES = [neon, bumper, fauxmot];
const $ = id => document.getElementById(id);

let room = null;
let lobby = { players: [], game: GAMES[0].id };
let server = null;
let client = null;
let lat = new Map();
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
  if (room && !room.isHost && lat.has(room.myId)) parts.push(`ping ${lat.get(room.myId)} ms`);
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

function busy(b, label) {
  for (const id of ['btn-create', 'btn-join']) $(id).disabled = b;
  $('home-status').textContent = b ? label : '';
}

async function create() {
  const name = getName(); if (!name) return;
  busy(true, 'Création de la room...');
  const h = new HostRoom(name);
  try {
    await h.open();
  } catch (e) { busy(false); return toast(e.message); }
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
  const name = getName(); if (!name) return;
  const code = $('code').value.trim().toUpperCase();
  if (!CODE_RE.test(code)) { $('code').focus(); return toast('Code invalide (5 caractères).'); }
  busy(true, 'Connexion à l\'hôte...');
  const c = new ClientRoom(name);
  c.onServerMsg = onServer;
  c.onFatal = msg => { toast(msg); leave(); };
  try {
    await c.join(code);
  } catch (e) { busy(false); return toast(e.message); }
  busy(false);
  room = c;
  room.code = code;
  history.replaceState(null, '', '#' + code);
  renderLobby();
  show('lobby');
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

function readOpts() {
  return { pairs: $('pairs').value.slice(0, 8000), only: $('pairs-only').checked };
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
    lat = new Map(m.l.filter(x => Array.isArray(x) && Number.isInteger(x[0]) && (x[1] === null || Number.isFinite(x[1]))).map(x => [x[0], x[1]]));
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
  const v = lat.get(id);
  if (v == null) return el('span', { class: 'ping', text: '...' });
  const cls = v < 60 ? 'good' : v < 150 ? 'mid' : 'bad';
  return el('span', { class: 'ping ' + cls, text: `${v} ms` });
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
  $('games').replaceChildren(...GAMES.map(g => el('div', {
    class: 'game-card' + (g.id === lobby.game ? ' sel' : '') + (room.isHost ? ' pick' : ''),
    tabindex: room.isHost ? '0' : null,
    onclick: () => { if (room.isHost) { lobby.game = g.id; sfx.blip(); pushLobby(); } },
    onkeydown: e => { if (room.isHost && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); lobby.game = g.id; pushLobby(); } },
  }, thumbOf(g.id), el('div', { class: 'gc-body' },
     el('h3', {}, el('span', { text: g.name }), el('span', { class: 'tag', text: `${g.min}-${g.max} joueurs` })),
     el('p', { text: g.desc }),
     g.id === lobby.game ? el('p', { class: 'ctrl', text: g.controls }) : null))));
  $('opts').classList.toggle('hidden', !(room.isHost && lobby.game === 'fauxmot'));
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
const unlock = () => unlockAudio();
window.addEventListener('pointerdown', unlock, { once: true });
window.addEventListener('keydown', unlock, { once: true });

try { $('name').value = localStorage.getItem('arcade4-name') || ''; } catch {}
const h = location.hash.slice(1).toUpperCase();
if (CODE_RE.test(h)) { $('code').value = h; $('btn-join').classList.add('primary'); }
window.addEventListener('beforeunload', () => { if (room) room.close(); });
if (document.fonts) for (const f of ['900 20px Orbitron', '700 20px Orbitron', '600 16px Rajdhani', '700 16px Rajdhani']) document.fonts.load(f).catch(() => {});
show('home');
($('name').value ? (CODE_RE.test(h) ? $('btn-join') : $('btn-create')) : $('name')).focus();
