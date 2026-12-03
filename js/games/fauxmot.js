import { el, scoreboard, shuffle, randInt, avatar, celebrate } from '../ui.js';
import { cleanText } from '../net.js';
import { THEMES } from '../words.js';
import { loop } from '../loop.js';
import { sfx } from '../sfx.js';

const CLUE_ROUNDS = 2, T_REVEAL = 25, T_CLUE = 40, T_VOTE = 60, T_GUESS = 30, CLUE_MAX = 32;

export function norm(s) {
  return String(s).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]/g, '');
}

function buildTheme(t) {
  const seen = new Set(), pairs = [];
  for (const g of t.groups) {
    const w = g.split('|');
    for (let i = 0; i < w.length; i++) for (let j = i + 1; j < w.length; j++) {
      const a = norm(w[i]), b = norm(w[j]);
      if (!a || !b || a === b) continue;
      const k = a < b ? a + '/' + b : b + '/' + a;
      if (seen.has(k)) continue;
      seen.add(k);
      pairs.push([w[i], w[j]]);
    }
  }
  return { id: t.id, name: t.name, pairs };
}
const BANK = THEMES.map(buildTheme);
const BY_ID = new Map(BANK.map(t => [t.id, t]));
export const THEME_LIST = BANK.map(t => ({ id: t.id, name: t.name, count: t.pairs.length }));
export const BANK_SIZE = BANK.reduce((n, t) => n + t.pairs.length, 0);

export function validThemes(ids) {
  if (!Array.isArray(ids)) return [];
  const out = [];
  for (const id of ids.slice(0, BANK.length)) if (typeof id === 'string' && BY_ID.has(id) && !out.includes(id)) out.push(id);
  return out;
}
function pick(ids) { const v = validThemes(ids); return v.length ? v : BANK.map(t => t.id); }

function mulberry32(a) {
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BANK_KEY = 'arcade4-fm-bank2';
let memBank = {};
const perms = new Map();
function freshSeed() { const r = new Uint32Array(1); crypto.getRandomValues(r); return r[0]; }
function loadAll() {
  let raw = memBank;
  try { const j = JSON.parse(localStorage.getItem(BANK_KEY) || 'null'); if (j && typeof j === 'object' && !Array.isArray(j)) raw = j; } catch {}
  const out = {};
  for (const t of BANK) {
    const st = Object.prototype.hasOwnProperty.call(raw, t.id) ? raw[t.id] : null;
    const n = t.pairs.length;
    const ok = st && typeof st === 'object' && Number.isInteger(st.seed) && st.seed >= 0 && st.seed <= 0xffffffff
      && Number.isInteger(st.pos) && st.pos >= 0 && st.pos < n && st.n === n;
    out[t.id] = ok ? { seed: st.seed, pos: st.pos, n } : { seed: freshSeed(), pos: 0, n };
  }
  return out;
}
function saveAll(all) {
  memBank = all;
  try { localStorage.setItem(BANK_KEY, JSON.stringify(all)); } catch {}
}
function permOf(t, seed) {
  const c = perms.get(t.id);
  if (c && c.seed === seed) return c.p;
  const n = t.pairs.length, p = new Uint16Array(n);
  for (let i = 0; i < n; i++) p[i] = i;
  const rnd = mulberry32(seed);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const x = p[i]; p[i] = p[j]; p[j] = x; }
  perms.set(t.id, { seed, p });
  return p;
}
function rand01() { const r = new Uint32Array(1); crypto.getRandomValues(r); return r[0] / 4294967296; }

export function bankNext(ids) {
  const all = loadAll(), sel = pick(ids);
  const left = sel.map(id => all[id].n - all[id].pos);
  let r = rand01() * left.reduce((a, b) => a + b, 0), k = 0;
  while (k < sel.length - 1 && r >= left[k]) { r -= left[k]; k++; }
  const t = BY_ID.get(sel[k]), st = all[t.id];
  const pair = t.pairs[permOf(t, st.seed)[st.pos]];
  st.pos++;
  if (st.pos >= st.n) { st.seed = freshSeed(); st.pos = 0; }
  saveAll(all);
  return [pair[0], pair[1], t.name];
}
export function bankCount(ids) { return pick(ids).reduce((n, id) => n + BY_ID.get(id).pairs.length, 0); }
export function bankRemaining(ids) { const all = loadAll(); return pick(ids).reduce((n, id) => n + all[id].n - all[id].pos, 0); }

function parsePairs(txt) {
  const out = [];
  if (typeof txt !== 'string') return out;
  for (const line of txt.split('\n').slice(0, 200)) {
    const parts = line.split('/');
    if (parts.length !== 2) continue;
    const a = cleanText(parts[0], 24), b = cleanText(parts[1], 24);
    if (a && b && norm(a) && norm(b) && norm(a) !== norm(b)) out.push([a, b, true]);
  }
  return out;
}

function server(api, opts) {
  const all = api.players;
  const scores = Object.fromEntries(all.map(p => [p.id, 0]));
  const custom = parsePairs(opts && opts.pairs);
  const only = !!(opts && opts.only && custom.length);
  const themes = validThemes(opts && opts.themes);
  let bag = shuffle(custom.map((_, i) => i)), game = 0;
  let order = [], imp = -1, civW = '', impW = '', theme = '', ph, turn, round, clues, ready, votes, deadline, res;
  const gone = new Set();

  function nextPair() {
    if (!bag.length && only) bag = shuffle(custom.map((_, i) => i));
    if (bag.length) { const p = custom[bag.pop()]; return [p[0], p[1], 'Paires perso']; }
    const [a, b, tn] = bankNext(themes);
    return randInt(2) ? [a, b, tn] : [b, a, tn];
  }

  function newRound() {
    game++;
    order = shuffle(all.filter(p => !gone.has(p.id)).map(p => p.id));
    ready = new Set(); votes = new Map(); clues = []; turn = 0; round = 1; res = null;
    if (order.length < 3) return cancel('Il faut 3 joueurs minimum.');
    imp = order[randInt(order.length)];
    if (order[0] === imp) {
      const j = 1 + randInt(order.length - 1);
      [order[0], order[j]] = [order[j], order[0]];
    }
    [civW, impW, theme] = nextPair();
    ph = 'reveal';
    deadline = Date.now() + T_REVEAL * 1000;
    for (const id of order) api.sendTo(id, { k: 'word', w: id === imp ? impW : civW });
    push();
  }

  function cancel(why) {
    ph = 'result';
    res = { win: 'cancel', why, imp, civ: civW, impw: impW, theme, votes: [], guess: null };
    deadline = 0;
    push();
  }

  function push() {
    api.broadcast({
      k: 'st', ph, game, order, turn: ph === 'clues' ? order[turn] : -1, round, clues,
      ready: [...ready], voted: [...votes.keys()], sus: ph === 'guess' ? imp : -1,
      left: deadline ? Math.max(0, deadline - Date.now()) : 0,
      scores, res,
    });
  }

  function startClues() { ph = 'clues'; turn = 0; round = 1; deadline = Date.now() + T_CLUE * 1000; push(); }

  function addClue(text) {
    clues.push([order[turn], text]);
    turn++;
    if (turn >= order.length) { turn = 0; round++; }
    if (round > CLUE_ROUNDS) { ph = 'vote'; deadline = Date.now() + T_VOTE * 1000; }
    else deadline = Date.now() + T_CLUE * 1000;
    push();
  }

  function resolveVote() {
    const tally = new Map();
    for (const t of votes.values()) tally.set(t, (tally.get(t) || 0) + 1);
    let max = 0, top = [];
    for (const [t, n] of tally) { if (n > max) { max = n; top = [t]; } else if (n === max) top.push(t); }
    const caught = top.length === 1 && top[0] === imp;
    if (caught) { ph = 'guess'; deadline = Date.now() + T_GUESS * 1000; api.sendTo(imp, { k: 'role', imp: true }); push(); }
    else finish(false, null);
  }

  function finish(caught, g) {
    let win;
    if (!caught) win = 'imp';
    else if (g !== null && norm(g) === norm(civW)) win = 'steal';
    else win = 'civ';
    if (win === 'civ') { for (const id of order) if (id !== imp) scores[id]++; }
    else scores[imp] += 2;
    ph = 'result'; deadline = 0;
    res = { win, imp, civ: civW, impw: impW, theme, votes: [...votes], guess: g };
    push();
  }

  const stopLoop = loop(250, () => {
    if (!deadline || Date.now() < deadline) return;
    if (ph === 'reveal') startClues();
    else if (ph === 'clues') addClue('(rien)');
    else if (ph === 'vote') resolveVote();
    else if (ph === 'guess') finish(true, null);
  });

  newRound();

  return {
    input(id, d) {
      if (!d || typeof d !== 'object' || typeof d.a !== 'string') return;
      if (d.a === 'next') { if (ph === 'result' && id === 0) newRound(); return; }
      if (!order.includes(id)) return;
      if (d.a === 'ready' && ph === 'reveal') {
        ready.add(id);
        if (order.every(x => ready.has(x))) startClues(); else push();
      } else if (d.a === 'clue' && ph === 'clues' && order[turn] === id) {
        const text = cleanText(d.text, CLUE_MAX);
        const n = norm(text);
        if (!text || !n) return api.sendTo(id, { k: 'err', m: 'Indice vide.' });
        const mine = norm(id === imp ? impW : civW);
        if (mine.length >= 3 && n.includes(mine)) return api.sendTo(id, { k: 'err', m: 'Interdit : ton indice contient ton mot.' });
        if (clues.some(c => norm(c[1]) === n)) return api.sendTo(id, { k: 'err', m: 'Indice déjà donné, trouve autre chose.' });
        addClue(text);
      } else if (d.a === 'vote' && ph === 'vote') {
        if (!Number.isInteger(d.target) || d.target === id || !order.includes(d.target)) return;
        votes.set(id, d.target);
        if (order.every(x => votes.has(x))) resolveVote(); else push();
      } else if (d.a === 'guess' && ph === 'guess' && id === imp) {
        const g = cleanText(d.text, 24);
        if (g) finish(true, g);
      }
    },
    leave(id) {
      gone.add(id);
      if (!order.includes(id) || ph === 'result') return;
      if (id === imp) return cancel("L'imposteur a quitté.");
      const idx = order.indexOf(id), wasTurn = ph === 'clues' && idx === turn;
      order = order.filter(x => x !== id);
      if (order.length < 3) return cancel('Plus assez de joueurs.');
      ready.delete(id);
      votes.delete(id);
      for (const [v, t] of votes) if (t === id) votes.delete(v);
      if (ph === 'clues') {
        if (idx < turn) turn--;
        if (turn >= order.length) { turn = 0; round++; }
        if (round > CLUE_ROUNDS) { ph = 'vote'; deadline = Date.now() + T_VOTE * 1000; }
        else if (wasTurn) deadline = Date.now() + T_CLUE * 1000;
      }
      if (ph === 'reveal' && order.every(x => ready.has(x))) return startClues();
      if (ph === 'vote' && order.every(x => votes.has(x))) return resolveVote();
      push();
    },
    stop() { stopLoop(); },
  };
}

function client(api) {
  const { players, myId } = api;
  const byId = Object.fromEntries(players.map(p => [p.id, p]));
  let word = '', st = null, dl = 0, myVote = -1, guessing = false, shown = false, lastSec = -1, seenClues = 0, celebrated = 0;
  const main = el('div', { class: 'fm' });
  const side = el('div', { class: 'side' });
  api.root.replaceChildren(main, side);
  let ringEl = null;

  const name = id => (byId[id] ? byId[id].name : '?');
  const P = id => byId[id] || { name: '?', color: '#888888' };
  const TOTAL = { reveal: T_REVEAL, clues: T_CLUE, vote: T_VOTE, guess: T_GUESS };

  let blinkIv = null;
  function blink(on) {
    if (on && !blinkIv) {
      let k = false;
      blinkIv = setInterval(() => { k = !k; document.title = k ? '>> A TOI <<' : 'Faux Mot'; }, 700);
    } else if (!on && blinkIv) {
      clearInterval(blinkIv); blinkIv = null; document.title = 'Arcade4';
    }
  }

  function ints(a) { return Array.isArray(a) ? a.filter(Number.isInteger) : []; }

  function sanitize(d) {
    const s = {
      ph: ['reveal', 'clues', 'vote', 'guess', 'result'].includes(d.ph) ? d.ph : 'reveal',
      game: Number.isInteger(d.game) ? d.game : 1,
      order: ints(d.order).filter(id => byId[id]),
      turn: Number.isInteger(d.turn) ? d.turn : -1,
      round: Number.isInteger(d.round) ? d.round : 1,
      clues: Array.isArray(d.clues) ? d.clues.filter(c => Array.isArray(c) && byId[c[0]]).map(c => [c[0], cleanText(c[1], CLUE_MAX)]) : [],
      ready: ints(d.ready), voted: ints(d.voted), sus: Number.isInteger(d.sus) ? d.sus : -1,
      left: Number.isFinite(d.left) ? d.left : 0,
      scores: d.scores && typeof d.scores === 'object' ? d.scores : {},
      res: null,
    };
    if (d.res && typeof d.res === 'object') {
      s.res = {
        win: ['imp', 'civ', 'steal', 'cancel'].includes(d.res.win) ? d.res.win : 'cancel',
        why: cleanText(d.res.why, 80), imp: Number.isInteger(d.res.imp) ? d.res.imp : -1,
        civ: cleanText(d.res.civ, 24), impw: cleanText(d.res.impw, 24), theme: cleanText(d.res.theme, 40),
        votes: Array.isArray(d.res.votes) ? d.res.votes.filter(v => Array.isArray(v) && Number.isInteger(v[0]) && Number.isInteger(v[1])) : [],
        guess: d.res.guess == null ? null : cleanText(d.res.guess, 24),
      };
    }
    return s;
  }

  function iWon(r) {
    if (!r || r.win === 'cancel') return false;
    return (r.win === 'civ') !== (r.imp === myId);
  }

  function onPhase(prev, cur) {
    if (prev && prev.ph === cur.ph && prev.turn === cur.turn) return;
    const myTurn = (cur.ph === 'clues' && cur.turn === myId) || (cur.ph === 'guess' && guessing);
    blink(myTurn);
    if (myTurn) sfx.turn();
    else if (cur.ph === 'vote' && (!prev || prev.ph !== 'vote')) sfx.go();
    else if (cur.ph === 'clues' && prev && prev.ph === 'clues') sfx.blip();
    if (cur.ph === 'result' && cur.res && (!prev || prev.ph !== 'result')) {
      if (cur.res.win === 'cancel') sfx.leave();
      else if (iWon(cur.res)) sfx.win();
      else sfx.lose();
    }
  }

  function msg(d) {
    if (d.k === 'word') { word = cleanText(d.w, 24); myVote = -1; guessing = false; shown = false; seenClues = 0; render(); }
    else if (d.k === 'role') { guessing = d.imp === true; render(); }
    else if (d.k === 'st') {
      const prev = st;
      st = sanitize(d);
      dl = Date.now() + st.left;
      if (st.ph !== 'vote') myVote = -1;
      onPhase(prev, st);
      render();
      if (st.ph === 'result' && st.res && iWon(st.res) && celebrated !== st.game) { celebrated = st.game; celebrate(api.root, ['#00f0ff', '#ff2bd6', '#ffe600', '#ffffff']); }
    } else if (d.k === 'err') {
      const e = main.querySelector('.fm-err');
      if (e) e.textContent = cleanText(d.m, 80);
      const inp = main.querySelector('.fm-act input');
      if (inp && inp.animate) inp.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-8px)' }, { transform: 'translateX(8px)' }, { transform: 'translateX(0)' }], { duration: 260 });
      sfx.leave();
    }
  }

  function flipCard() {
    const card = el('div', { class: 'flip' + (shown ? ' open' : ''), title: 'Clique pour retourner' },
      el('div', { class: 'inner' },
        el('div', { class: 'face back' }, el('div', { class: 'q', text: '?' }), el('div', { class: 'h', text: 'Clique pour voir ton mot' })),
        el('div', { class: 'face front' }, el('div', { class: 'h', text: 'Ton mot secret' }), el('div', { class: 'w', text: word || '...' }), el('div', { class: 'h', text: 'clique pour cacher' }))));
    card.addEventListener('click', () => { shown = !shown; card.classList.toggle('open', shown); sfx.blip(); });
    return card;
  }

  function ring() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 64 64');
    for (const cls of ['trk', 'prog']) {
      const c = document.createElementNS(NS, 'circle');
      c.setAttribute('cx', '32'); c.setAttribute('cy', '32'); c.setAttribute('r', '27'); c.setAttribute('class', cls);
      if (cls === 'prog') { c.setAttribute('stroke-dasharray', String(2 * Math.PI * 27)); }
      svg.append(c);
    }
    return el('div', { class: 'ring' }, svg, el('span'));
  }

  function render() {
    if (!st) return;
    const old = main.querySelector('.fm-act input');
    const keep = old ? { v: old.value, f: document.activeElement === old } : null;
    const box = el('div', { class: 'fm-box' });
    const phaseTxt = { reveal: 'Mémorise ton mot', clues: `Indices · tour ${Math.min(st.round, CLUE_ROUNDS)}/${CLUE_ROUNDS}`, vote: "Démasquez l'imposteur", guess: 'Dernière chance', result: 'Révélation' }[st.ph];
    ringEl = st.ph === 'result' ? null : ring();
    box.append(el('div', { class: 'fm-head' },
      el('div', { class: 'fm-phase' }, el('div', { class: 'k', text: `Manche ${st.game}` }), el('div', { class: 't', text: phaseTxt })),
      ringEl));

    if (st.ph !== 'result' && st.order.includes(myId)) box.append(flipCard());

    if (st.ph === 'reveal') {
      const done = st.ready.includes(myId);
      const btn = el('button', { class: 'big', text: done ? 'Prêt · en attente des autres' : 'Je suis prêt', onclick: () => { sfx.blip(); api.send({ a: 'ready' }); } });
      btn.disabled = done;
      box.append(btn,
        el('div', { class: 'fm-ready' }, el('span', { text: `${st.ready.length}/${st.order.length} prêts` }),
          el('span', { class: 'avs' }, ...st.order.map(id => avatar(P(id), 'sm' + (st.ready.includes(id) ? '' : ' off'))))),
        el('div', { class: 'fm-rules' },
          el('div', {}, el('b', { text: 'LE BUT' }), "Un joueur a un mot proche mais différent. Personne ne sait qui, même pas lui."),
          el('div', {}, el('b', { text: 'LES INDICES' }), `${CLUE_ROUNDS} tours, un mot ou deux. Prouve que tu sais, sans trop en dire.`),
          el('div', {}, el('b', { text: 'LE VOTE' }), "Le plus voté est éliminé. Égalité : l'imposteur s'en sort."),
          el('div', {}, el('b', { text: 'LE VOL' }), "Démasqué, l'imposteur gagne quand même s'il devine votre mot.")));
    }

    const r = st.ph === 'result' ? st.res : null;
    const received = new Map();
    if (r) for (const [, t] of r.votes) received.set(t, (received.get(t) || 0) + 1);

    const list = el('div', { class: 'fm-clues' });
    for (const id of st.order) {
      const p = P(id);
      const cls = ['fm-pl'];
      if (id === myId) cls.push('me');
      if (st.ph === 'clues' && st.turn === id) cls.push('turn');
      const canVote = st.ph === 'vote' && id !== myId && st.order.includes(myId);
      if (canVote) cls.push('vote');
      if (canVote && myVote === id) cls.push('voted');
      if (r && r.win !== 'cancel' && r.imp === id) cls.push('imp');
      const nv = received.get(id);
      const chips = [];
      st.clues.forEach((c, i) => {
        if (c[0] !== id) return;
        chips.push(el('span', { class: (c[1] === '(rien)' ? 'none' : '') + (i >= seenClues ? ' new' : ''), text: c[1] }));
      });
      const nm = el('div', { class: 'nm' }, el('span', { text: p.name }));
      if (st.ph === 'clues' && st.turn === id) nm.append(el('span', { class: 'typing' }, el('i'), el('i'), el('i'), ' écrit'));
      if (st.ph === 'vote' && st.voted.includes(id)) nm.append(el('span', { class: 'voted-badge', text: 'a voté' }));
      if (r && nv) nm.append(el('span', { class: 'votes', text: `${nv} vote${nv > 1 ? 's' : ''}` }));
      const card = el('div', { class: cls.join(' '), style: { '--c': p.color } },
        avatar(p),
        el('div', { class: 'body' }, nm, el('div', { class: 'cl' }, ...chips)));
      if (canVote) card.addEventListener('click', () => { myVote = id; sfx.blip(); api.send({ a: 'vote', target: id }); render(); });
      list.append(card);
    }
    seenClues = st.clues.length;

    if (st.ph === 'clues' && st.turn === myId) {
      const inp = el('input', { maxlength: String(CLUE_MAX), placeholder: "C'est à toi : ton indice", autocomplete: 'off' });
      const send = () => { const v = inp.value.trim(); if (v) api.send({ a: 'clue', text: v }); };
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') send(); });
      box.append(el('div', { class: 'fm-act' }, inp, el('button', { class: 'alt', text: 'Envoyer', onclick: send })), el('div', { class: 'fm-err' }));
      queueMicrotask(() => { if (keep) inp.value = keep.v; if (!keep || keep.f) inp.focus(); });
    } else if (st.ph === 'clues') {
      box.append(el('div', { class: 'fm-msg', text: `${name(st.turn)} réfléchit à son indice...` }));
    }

    if (st.ph === 'vote') box.append(el('div', { class: 'fm-msg', text: st.order.includes(myId) ? `Clique sur ton suspect, tu peux changer d'avis · ${st.voted.length}/${st.order.length} votes` : `${st.voted.length}/${st.order.length} votes` }));

    if (st.ph === 'guess') {
      box.append(el('div', { class: 'fm-res' },
        el('div', { class: 'big-txt', text: guessing ? 'DÉMASQUÉ' : `${name(st.sus)} démasqué`, style: { color: '#ff2bd6' } }),
        el('div', { class: 'sub', text: guessing ? 'Devine le mot des autres pour voler la victoire' : 'Il tente de deviner votre mot...' })));
      if (guessing) {
        const inp = el('input', { maxlength: '24', placeholder: 'Le mot des autres ?', autocomplete: 'off' });
        const send = () => { const v = inp.value.trim(); if (v) api.send({ a: 'guess', text: v }); };
        inp.addEventListener('keydown', e => { if (e.key === 'Enter') send(); });
        box.append(el('div', { class: 'fm-act' }, inp, el('button', { class: 'alt', text: 'Deviner', onclick: send })));
        queueMicrotask(() => { if (keep) inp.value = keep.v; inp.focus(); });
      }
    }

    if (r) {
      const head = {
        imp: [`${name(r.imp)} s'en sort`, "L'imposteur n'a pas été démasqué · +2", '#ff2bd6'],
        steal: [`${name(r.imp)} vole la victoire`, 'Démasqué, mais il a deviné le mot · +2', '#ff2bd6'],
        civ: ['Les civils gagnent', `${name(r.imp)} était l'imposteur · +1 par civil`, '#39ff14'],
        cancel: ['Manche annulée', r.why || '', '#9a93c4'],
      }[r.win];
      const resEl = el('div', { class: 'fm-res' },
        el('div', { class: 'big-txt', text: head[0], style: { color: head[2] } }),
        el('div', { class: 'sub', text: head[1] }));
      if (r.win !== 'cancel') {
        resEl.append(el('div', { class: 'words' },
          el('div', { class: 'wcard civ' }, el('div', { class: 'h', text: 'Mot des civils' }), el('div', { class: 'w', text: r.civ })),
          el('div', { class: 'wcard imp' }, el('div', { class: 'h', text: "Mot de l'imposteur" }), el('div', { class: 'w', text: r.impw }))));
        if (r.theme) resEl.append(el('p', { class: 'hint', text: `Thème : ${r.theme}` }));
        if (r.guess) resEl.append(el('p', { class: 'hint', text: `Proposition de l'imposteur : « ${r.guess} »` }));
      }
      box.append(resEl);
      if (r.win !== 'cancel') box.append(list);
      if (api.isHost) box.append(el('button', { class: 'big', text: 'Manche suivante', onclick: () => api.send({ a: 'next' }) }));
      else box.append(el('div', { class: 'hint wait' }, el('span', { class: 'dots' }, el('i'), el('i'), el('i')), "En attente de l'hôte"));
    } else if (st.ph !== 'reveal') box.append(list);

    main.replaceChildren(box);
    renderSide();
    tickTimer();
  }

  function renderSide() {
    if (!st) return;
    side.replaceChildren(el('div', { class: 'label', text: 'Scores' }),
      scoreboard(players, st.scores, { present: api.present(), tags: { [myId]: 'toi' } }),
      el('div', { class: 'label', text: 'Points' }),
      el('div', { class: 'keys', text: "Imposteur démasqué : +1 par civil." }),
      el('div', { class: 'keys', text: "Imposteur qui s'en sort ou devine le mot : +2." }),
      el('div', { class: 'keys', text: 'Conseil : jouez en vocal, même pièce ou Discord.' }));
  }

  function tickTimer() {
    if (!ringEl || !st) return;
    const ms = Math.max(0, dl - Date.now());
    const s = Math.ceil(ms / 1000);
    const total = (TOTAL[st.ph] || 1) * 1000;
    const bar = ringEl.querySelector('.prog');
    const C = 2 * Math.PI * 27;
    if (bar) bar.setAttribute('stroke-dashoffset', String(C * (1 - Math.min(1, ms / total))));
    ringEl.querySelector('span').textContent = String(s);
    ringEl.classList.toggle('urgent', s <= 5);
    const urgent = (st.ph === 'clues' && st.turn === myId) || (st.ph === 'guess' && guessing) || (st.ph === 'vote' && myVote < 0 && st.order.includes(myId));
    if (urgent && s <= 5 && s > 0 && s !== lastSec) sfx.count();
    lastSec = s;
  }
  const iv = setInterval(tickTimer, 200);

  return { msg, roster: renderSide, stop() { clearInterval(iv); blink(false); } };
}

export default {
  id: 'fauxmot', name: 'Faux Mot', min: 3, max: 8,
  desc: "Bluff : tout le monde a le même mot sauf l'imposteur. Indices, vote, et chance de vol.",
  controls: 'Clavier ou tactile. Mieux en vocal (même pièce ou Discord).',
  server, client,
};
