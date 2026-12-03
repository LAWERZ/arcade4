import { loop } from './loop.js';
import { TURN_ENDPOINT } from './config.js';

const PREFIX = 'arcade4-v1-';
const ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_RE = /^[A-HJ-NP-Z2-9]{5}$/;
export const MAX_PLAYERS = 8;
export const COLORS = ['#00f0ff', '#ff2bd6', '#ffe600', '#39ff14', '#ff8a1f', '#a46bff', '#ff3b3b', '#4d7cff'];

const MAX_IN = 1024;
const MAX_OUT = 64 * 1024;
const RATE = 90;
const PING_MS = 2000;
const CLIENT_TIMEOUT = 12000;
const HOST_TIMEOUT = 9000;
const JOIN_TIMEOUT = 20000;
const STUN = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
const ICE_URL_RE = /^(stun|turns?):[a-z0-9.-]{1,253}(:\d{1,5})?(\?transport=(udp|tcp))?$/i;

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

function validIce(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const s of list.slice(0, 8)) {
    if (!s || typeof s !== 'object') continue;
    const urls = (Array.isArray(s.urls) ? s.urls : [s.urls]).filter(u => typeof u === 'string' && ICE_URL_RE.test(u)).slice(0, 12);
    if (!urls.length) continue;
    const o = { urls };
    if (typeof s.username === 'string' && typeof s.credential === 'string' && s.username.length < 1024 && s.credential.length < 1024) { o.username = s.username; o.credential = s.credential; }
    out.push(o);
  }
  return out;
}

let iceCache = null;
export async function getIce() {
  if (iceCache && iceCache.exp > Date.now()) return iceCache.v;
  const v = { servers: STUN, relay: false, note: '' };
  if (!TURN_ENDPOINT) v.note = 'Aucun relais TURN configuré.';
  else {
    try {
      const r = await fetch(TURN_ENDPOINT, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error(String(r.status));
      const ice = validIce((await r.json()).iceServers);
      if (!ice.some(s => s.username && s.urls.some(u => u.startsWith('turn')))) throw new Error('vide');
      v.servers = [...ice, ...STUN];
      v.relay = true;
    } catch {
      v.note = 'Relais TURN injoignable.';
    }
  }
  iceCache = { v, exp: Date.now() + (v.relay ? 30 * 60 * 1000 : 15 * 1000) };
  return v;
}

function makePeer(id, ice) {
  return new window.Peer(id, { debug: 0, config: { iceServers: ice.servers } });
}

export async function linkType(pc) {
  if (!pc || !pc.getStats) return null;
  try {
    const st = await pc.getStats();
    let pair = null;
    st.forEach(x => { if (x.type === 'transport' && x.selectedCandidatePairId) pair = st.get(x.selectedCandidatePairId); });
    if (!pair) st.forEach(x => { if (!pair && x.type === 'candidate-pair' && x.state === 'succeeded' && (x.selected || x.nominated)) pair = x; });
    if (!pair) return null;
    const t = [st.get(pair.localCandidateId), st.get(pair.remoteCandidateId)].map(c => c && c.candidateType);
    if (t.includes('relay')) return 'relay';
    if (t.includes('srflx') || t.includes('prflx')) return 'nat';
    return 'direct';
  } catch { return null; }
}

export async function probeNetwork(ms = 7000) {
  const ice = await getIce();
  const pc = new RTCPeerConnection({ iceServers: ice.servers });
  const seen = new Set();
  pc.onicecandidate = e => { const m = e.candidate && / typ (host|srflx|relay)/.exec(e.candidate.candidate); if (m) seen.add(m[1]); };
  pc.createDataChannel('probe');
  await pc.setLocalDescription(await pc.createOffer());
  await new Promise(res => {
    const t = setTimeout(res, ms);
    pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } };
  });
  pc.close();
  return { host: seen.has('host'), nat: seen.has('srflx'), relay: seen.has('relay'), relayConfigured: ice.relay, note: ice.note };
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
    this.ice = await getIce();
    for (let i = 0; i < 4; i++) {
      const code = genCode();
      try {
        this.peer = await new Promise((res, rej) => {
          const p = makePeer(PREFIX + code, this.ice);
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
      linkType(p.conn.peerConnection).then(l => { if (l) p.link = l; });
    }
    this.broadcast({ t: 'lat', l: this.players.map(p => [p.id, p.rtt, p.link || null]) });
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
    this.link = null;
    this.onServerMsg = () => {};
    this.onFatal = () => {};
    this.onStage = () => {};
  }

  cancel() {
    if (this.myId < 0 && this._fail) this._fail('Annulé.');
    this.close();
  }

  async join(code) {
    if (!CODE_RE.test(code)) throw new Error('Code invalide.');
    this.onStage('Préparation du réseau...');
    const ice = await getIce();
    this.ice = ice;
    return new Promise((res, rej) => {
      if (this.dead) return rej(new Error('Annulé.'));
      const peer = makePeer(undefined, ice);
      this.peer = peer;
      let done = false;
      const cands = new Set();
      const fatal = msg => { if (this.dead) return; this.close(); this.onFatal(msg); };
      const fail = msg => { if (!done) { done = true; clearTimeout(to); this.dead = true; peer.destroy(); rej(new Error(msg)); } else fatal(msg); };
      this._fail = fail;
      const iceFail = () => {
        const seen = [...cands].join(', ') || 'aucun';
        const why = ice.relay
          ? 'Liaison impossible, même via le relais. Réessaie, ou coupe WARP le temps de la partie.'
          : `Liaison pair-à-pair impossible (WARP, pare-feu ou Wi-Fi qui isole les appareils). ${ice.note} Voir le README.`;
        fail(`${why} [candidats : ${seen}]`);
      };
      let brokerOk = false;
      const answered = () => { const pc = this.conn && this.conn.peerConnection; return !!(pc && pc.remoteDescription); };
      const to = setTimeout(() => {
        if (answered() || cands.size) iceFail();
        else if (brokerOk) fail("L'hôte ne répond pas : room fermée ou onglet de l'hôte en veille.");
        else fail('Serveur de mise en relation injoignable (réseau ou pare-feu).');
      }, JOIN_TIMEOUT);
      this.onStage('Connexion au serveur de mise en relation...');
      peer.on('error', e => fail(peerErr(e)));
      peer.on('open', () => {
        brokerOk = true;
        this.onStage('Recherche de la room...');
        const conn = peer.connect(PREFIX + code, { serialization: 'raw', reliable: true });
        this.conn = conn;
        const watch = () => {
          const pc = conn.peerConnection;
          if (!pc) return setTimeout(watch, 100);
          pc.addEventListener('icecandidate', e => { const m = e.candidate && / typ (host|srflx|relay)/.exec(e.candidate.candidate); if (m) cands.add(m[1]); });
          pc.addEventListener('signalingstatechange', () => { if (!done && pc.remoteDescription) this.onStage("Room trouvée, liaison avec l'hôte..."); });
          pc.addEventListener('iceconnectionstatechange', () => {
            const st = pc.iceConnectionState;
            if (done) return;
            if (st === 'checking') this.onStage(ice.relay ? 'Liaison avec l\'hôte (relais dispo)...' : 'Liaison avec l\'hôte...');
            else if (st === 'failed') iceFail();
          });
        };
        watch();
        conn.on('open', () => { this.onStage('Connecté, entrée dans la room...'); conn.send(JSON.stringify({ t: 'hello', name: this.name })); });
        conn.on('data', raw => {
          const m = parse(raw, MAX_OUT);
          if (!m) return;
          this.lastMsg = performance.now();
          if (!done) {
            if (m.t === 'welcome' && Number.isInteger(m.id)) {
              done = true; clearTimeout(to); this.myId = m.id;
              this.stopDog = loop(1000, () => { if (performance.now() - this.lastMsg > HOST_TIMEOUT) fatal("Connexion à l'hôte perdue."); });
              setTimeout(() => linkType(conn.peerConnection).then(l => { this.link = l; }), 1500);
              res();
            } else if (m.t === 'reject') fail(cleanText(m.reason, 80) || 'Refusé.');
            return;
          }
          if (m.t === 'ping') { if (Number.isFinite(m.ts)) conn.send(JSON.stringify({ t: 'pong', ts: m.ts })); return; }
          this.onServerMsg(m);
        });
        conn.on('close', () => { if (done) fatal("L'hôte a quitté."); else if (answered() || cands.size) iceFail(); else fail('Connexion fermée.'); });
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
