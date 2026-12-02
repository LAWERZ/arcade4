import { loop } from './loop.js';

const PREFIX = 'arcade4-v1-';
const ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_RE = /^[A-HJ-NP-Z2-9]{5}$/;
export const MAX_PLAYERS = 4;
export const COLORS = ['#00f0ff', '#ff2bd6', '#ffe600', '#39ff14'];

const MAX_IN = 1024;
const MAX_OUT = 64 * 1024;
const RATE = 90;
const PING_MS = 2000;
const CLIENT_TIMEOUT = 12000;
const HOST_TIMEOUT = 9000;

export function genCode(n = 5) {
  const a = new Uint32Array(n);
  crypto.getRandomValues(a);
  return Array.from(a, x => ALPH[x % ALPH.length]).join('');
}

export function cleanText(s, max) {
  if (typeof s !== 'string') return '';
  return s.normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim().slice(0, max);
}

function parse(data, max) {
  if (typeof data !== 'string' || data.length > max) return null;
  try {
    const m = JSON.parse(data);
    return m && typeof m === 'object' && !Array.isArray(m) && typeof m.t === 'string' ? m : null;
  } catch { return null; }
}

function makePeer(id) {
  return new window.Peer(id, { debug: 0 });
}

function peerErr(e) {
  const t = e && e.type;
  if (t === 'peer-unavailable') return 'Room introuvable.';
  if (t === 'unavailable-id') return 'Code déjà pris.';
  if (t === 'browser-incompatible') return 'Navigateur incompatible WebRTC.';
  if (t === 'network' || t === 'server-error' || t === 'socket-error' || t === 'socket-closed') return 'Serveur de signalisation injoignable.';
  return 'Erreur réseau.';
}

export class HostRoom {
  constructor(name) {
    this.isHost = true;
    this.myId = 0;
    this.players = [{ id: 0, name, color: COLORS[0], conn: null, rtt: 0, seen: performance.now() }];
    this.locked = false;
    this.onClientMsg = () => {};
    this.onServerMsg = () => {};
    this.onRoster = () => {};
    this.onFatal = () => {};
  }

  async open() {
    for (let i = 0; i < 4; i++) {
      const code = genCode();
      try {
        this.peer = await new Promise((res, rej) => {
          const p = makePeer(PREFIX + code);
          p.once('open', () => res(p));
          p.once('error', e => { p.destroy(); rej(e); });
        });
        this.code = code;
        this.peer.on('connection', c => this._accept(c));
        this.peer.on('error', e => { if (e.type !== 'peer-unavailable') console.warn(e.type); });
        this.peer.on('disconnected', () => { if (!this.peer.destroyed) this.peer.reconnect(); });
        this.stopPing = loop(PING_MS, () => this._ping());
        return code;
      } catch (e) {
        if (e.type !== 'unavailable-id') throw new Error(peerErr(e));
      }
    }
    throw new Error('Impossible de créer la room.');
  }

  _ping() {
    const now = performance.now();
    for (const p of this.players) {
      if (!p.conn) continue;
      if (now - p.seen > CLIENT_TIMEOUT) { p.conn.close(); continue; }
      this._raw(p.conn, { t: 'ping', ts: Math.round(now) });
    }
    this.broadcast({ t: 'lat', l: this.players.map(p => [p.id, p.rtt]) });
  }

  _freeSlot() {
    for (let id = 1; id < MAX_PLAYERS; id++) if (!this.players.some(p => p.id === id)) return id;
    return -1;
  }

  _accept(conn) {
    let player = null;
    let tokens = RATE, last = performance.now();
    const kill = setTimeout(() => { if (!player) conn.close(); }, 10000);
    conn.on('data', raw => {
      const now = performance.now();
      tokens = Math.min(RATE, tokens + (now - last) * RATE / 1000);
      last = now;
      if (tokens < 1) return;
      tokens--;
      const m = parse(raw, MAX_IN);
      if (!m) return;
      if (!player) {
        if (m.t !== 'hello') return;
        const reject = r => { this._raw(conn, { t: 'reject', reason: r }); setTimeout(() => conn.close(), 300); };
        if (this.locked) return reject('Partie en cours, réessaie à la fin de la manche.');
        const id = this._freeSlot();
        if (id < 0) return reject('Room pleine.');
        clearTimeout(kill);
        player = { id, name: this._uniqueName(cleanText(m.name, 16) || 'Joueur'), color: COLORS[id], conn, rtt: null, seen: now };
        this.players.push(player);
        this.players.sort((a, b) => a.id - b.id);
        this._raw(conn, { t: 'welcome', id });
        this.onRoster();
        return;
      }
      player.seen = now;
      if (m.t === 'pong') {
        const rtt = now - Number(m.ts);
        if (Number.isFinite(rtt) && rtt >= 0 && rtt < 60000) player.rtt = Math.round(rtt);
      } else if (m.t === 'in') this.onClientMsg(player.id, m.d);
    });
    conn.on('close', () => {
      clearTimeout(kill);
      if (!player) return;
      this.players = this.players.filter(p => p !== player);
      this.onRoster(player.id);
      player = null;
    });
    conn.on('error', () => conn.close());
  }

  _uniqueName(n) {
    let name = n, i = 2;
    while (this.players.some(p => p.name === name)) name = `${n.slice(0, 13)}#${i++}`;
    return name;
  }

  _raw(conn, msg) {
    const s = JSON.stringify(msg);
    if (s.length > MAX_OUT) { console.warn('msg trop gros', msg.t); return; }
    if (conn && conn.open) conn.send(s);
  }

  roster() { return this.players.map(({ id, name, color }) => ({ id, name, color })); }

  broadcast(msg) {
    const s = JSON.stringify(msg);
    if (s.length > MAX_OUT) { console.warn('msg trop gros', msg.t); return; }
    for (const p of this.players) if (p.conn && p.conn.open) p.conn.send(s);
    queueMicrotask(() => this.onServerMsg(JSON.parse(s)));
  }

  sendTo(id, msg) {
    if (id === 0) { const s = JSON.stringify(msg); queueMicrotask(() => this.onServerMsg(JSON.parse(s))); return; }
    const p = this.players.find(x => x.id === id);
    if (p) this._raw(p.conn, msg);
  }

  send(d) {
    const s = JSON.stringify(d);
    queueMicrotask(() => this.onClientMsg(0, JSON.parse(s)));
  }

  close() {
    if (this.stopPing) this.stopPing();
    if (this.peer) this.peer.destroy();
  }
}

export class ClientRoom {
  constructor(name) {
    this.isHost = false;
    this.name = name;
    this.myId = -1;
    this.onServerMsg = () => {};
    this.onFatal = () => {};
  }

  join(code) {
    return new Promise((res, rej) => {
      if (!CODE_RE.test(code)) return rej(new Error('Code invalide.'));
      const peer = makePeer();
      this.peer = peer;
      let done = false;
      const fatal = msg => { if (this.dead) return; this.close(); this.onFatal(msg); };
      const fail = msg => { if (!done) { done = true; this.dead = true; peer.destroy(); rej(new Error(msg)); } else fatal(msg); };
      const to = setTimeout(() => fail('Délai dépassé. Hôte injoignable (NAT/WARP ?).'), 15000);
      peer.on('error', e => fail(peerErr(e)));
      peer.on('open', () => {
        const conn = peer.connect(PREFIX + code, { serialization: 'raw', reliable: true });
        this.conn = conn;
        conn.on('open', () => conn.send(JSON.stringify({ t: 'hello', name: this.name })));
        conn.on('data', raw => {
          const m = parse(raw, MAX_OUT);
          if (!m) return;
          this.lastMsg = performance.now();
          if (!done) {
            if (m.t === 'welcome' && Number.isInteger(m.id)) {
              done = true; clearTimeout(to); this.myId = m.id;
              this.stopDog = loop(1000, () => { if (performance.now() - this.lastMsg > HOST_TIMEOUT) fatal("Connexion à l'hôte perdue."); });
              res();
            } else if (m.t === 'reject') { clearTimeout(to); fail(cleanText(m.reason, 80) || 'Refusé.'); }
            return;
          }
          if (m.t === 'ping') { if (Number.isFinite(m.ts)) conn.send(JSON.stringify({ t: 'pong', ts: m.ts })); return; }
          this.onServerMsg(m);
        });
        conn.on('close', () => { clearTimeout(to); if (done) fatal("L'hôte a quitté."); else fail('Connexion fermée.'); });
      });
    });
  }

  send(d) { if (this.conn && this.conn.open) this.conn.send(JSON.stringify({ t: 'in', d })); }

  close() {
    this.dead = true;
    if (this.stopDog) this.stopDog();
    this.stopDog = null;
    if (this.peer && !this.peer.destroyed) this.peer.destroy();
  }
}
