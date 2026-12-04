import { el, scoreboard, shuffle, randInt, avatar, celebrate } from '../ui.js';
import { cleanText } from '../net.js';
import { QPAIRS } from '../questions.js';
import { loop } from '../loop.js';
import { sfx } from '../sfx.js';

const T_REVEAL = 25, T_ANSWER = 60, T_VOTE = 90, ANS_MAX = 16, Q_MAX = 120;
const ANS_RE = /^[0-9 +\-/:.,%°hkx~<>=€$()]{1,16}$/;
const ANS_STRIP = /[^0-9 +\-/:.,%°hkx~<>=€$()]/g;

export function cleanAnswer(s) {
  if (typeof s !== 'string') return '';
  const t = s.normalize('NFKC').toLowerCase().replace(/[−–—]/g, '-').replace(/\s+/g, ' ').trim().slice(0, ANS_MAX);
  return ANS_RE.test(t) && /[0-9]/.test(t) ? t : '';
}

function mulberry32(a) {
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BANK_KEY = 'arcade4-fc-bank';
const N = QPAIRS.length;
let memBank = null, perm = null, permSeed = -1;
function freshSeed() { const r = new Uint32Array(1); crypto.getRandomValues(r); return r[0]; }
function loadBank() {
  let st = memBank;
  try { st = JSON.parse(localStorage.getItem(BANK_KEY) || 'null') || memBank; } catch {}
  const ok = st && typeof st === 'object' && Number.isInteger(st.seed) && st.seed >= 0 && st.seed <= 0xffffffff
    && Number.isInteger(st.pos) && st.pos >= 0 && st.pos < N && st.n === N;
  return ok ? { seed: st.seed, pos: st.pos, n: N } : { seed: freshSeed(), pos: 0, n: N };
}
function bankNext() {
  const st = loadBank();
  if (!perm || permSeed !== st.seed) {
    perm = Array.from({ length: N }, (_, i) => i);
    const rnd = mulberry32(st.seed);
    for (let i = N - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
    permSeed = st.seed;
  }
  const q = QPAIRS[perm[st.pos]];
  st.pos++;
  if (st.pos >= N) { st.seed = freshSeed(); st.pos = 0; }
  memBank = st;
  try { localStorage.setItem(BANK_KEY, JSON.stringify(st)); } catch {}
  return q;
}
export const QBANK_SIZE = N;
export function qbankRemaining() { return N - loadBank().pos; }

function parseQPairs(txt) {
  const out = [];
  if (typeof txt !== 'string') return out;
  for (const line of txt.split('\n').slice(0, 100)) {
    const parts = line.split('|');
    if (parts.length !== 2) continue;
    const a = cleanText(parts[0], Q_MAX), b = cleanText(parts[1], Q_MAX);
    if (a && b && a.toLowerCase() !== b.toLowerCase()) out.push([a, b]);
  }
  return out;
}

function server(api, opts) {
  const all = api.players;
  const scores = Object.fromEntries(all.map(p => [p.id, 0]));
  const custom = parseQPairs(opts && opts.qpairs);
  const only = !!(opts && opts.qonly && custom.length);
  let bag = shuffle(custom.map((_, i) => i)), game = 0;
  let order = [], imp = -1, civQ = '', impQ = '', ph, ready, answers, votes, deadline, res;
  const gone = new Set();

  function nextPair() {
    if (!bag.length && only) bag = shuffle(custom.map((_, i) => i));
    const p = bag.length ? custom[bag.pop()] : bankNext();
    return randInt(2) ? [p[0], p[1]] : [p[1], p[0]];
  }

  function newRound() {
    game++;
    order = shuffle(all.filter(p => !gone.has(p.id)).map(p => p.id));
    ready = new Set(); answers = new Map(); votes = new Map(); res = null;
    if (order.length < 3) return cancel('Il faut 3 joueurs minimum.');
    imp = order[randInt(order.length)];
    [civQ, impQ] = nextPair();
    ph = 'reveal';
    deadline = Date.now() + T_REVEAL * 1000;
    for (const id of order) api.sendTo(id, { k: 'q', q: id === imp ? impQ : civQ });
    push();
  }

  function cancel(why) {
    ph = 'result';
    res = { win: 'cancel', why, imp, civ: civQ, impq: impQ, votes: [] };
    deadline = 0;
    push();
  }

  function push() {
    const open = ph === 'vote' || ph === 'result';
    api.broadcast({
      k: 'st', ph, game, order,
      ready: [...ready], answered: [...answers.keys()], voted: [...votes.keys()],
      answers: open ? order.map(id => [id, answers.get(id) || '']) : [],
      civ: open ? civQ : '',
      left: deadline ? Math.max(0, deadline - Date.now()) : 0,
      scores, res,
    });
  }

  function startAnswers() { ph = 'answer'; deadline = Date.now() + T_ANSWER * 1000; push(); }
  function startVote() { ph = 'vote'; deadline = Date.now() + T_VOTE * 1000; push(); }

  function resolveVote() {
    const tally = new Map();
    for (const t of votes.values()) tally.set(t, (tally.get(t) || 0) + 1);
    let max = 0, top = [];
    for (const [t, n] of tally) { if (n > max) { max = n; top = [t]; } else if (n === max) top.push(t); }
    const caught = top.length === 1 && top[0] === imp;
    if (caught) { for (const id of order) if (id !== imp) scores[id]++; }
    else scores[imp] += 2;
    ph = 'result'; deadline = 0;
    res = { win: caught ? 'civ' : 'imp', imp, civ: civQ, impq: impQ, votes: [...votes] };
    push();
  }

  const stopLoop = loop(250, () => {
    if (!deadline || Date.now() < deadline) return;
    if (ph === 'reveal') startAnswers();
    else if (ph === 'answer') startVote();
    else if (ph === 'vote') resolveVote();
  });

  newRound();

  return {
    input(id, d) {
      if (!d || typeof d !== 'object' || typeof d.a !== 'string') return;
      if (d.a === 'next') { if (ph === 'result' && id === 0) newRound(); return; }
      if (!order.includes(id)) return;
      if (d.a === 'ready' && ph === 'reveal') {
        ready.add(id);
        if (order.every(x => ready.has(x))) startAnswers(); else push();
      } else if (d.a === 'ans' && ph === 'answer') {
        const v = cleanAnswer(d.text);
        if (!v) return api.sendTo(id, { k: 'err', m: 'Uniquement des chiffres et + - / : . , % ° h k x' });
        answers.set(id, v);
        api.sendTo(id, { k: 'mine', v });
        if (order.every(x => answers.has(x))) startVote(); else push();
      } else if (d.a === 'vote' && ph === 'vote') {
        if (!Number.isInteger(d.target) || d.target === id || !order.includes(d.target)) return;
        votes.set(id, d.target);
        if (order.every(x => votes.has(x))) resolveVote(); else push();
      }
    },
    leave(id) {
      gone.add(id);
      if (!order.includes(id) || ph === 'result') return;
      if (id === imp) return cancel("L'imposteur a quitté.");
      order = order.filter(x => x !== id);
      if (order.length < 3) return cancel('Plus assez de joueurs.');
      ready.delete(id);
      answers.delete(id);
      votes.delete(id);
      for (const [v, t] of votes) if (t === id) votes.delete(v);
      if (ph === 'reveal' && order.every(x => ready.has(x))) return startAnswers();
      if (ph === 'answer' && order.every(x => answers.has(x))) return startVote();
      if (ph === 'vote' && order.every(x => votes.has(x))) return resolveVote();
      push();
    },
    stop() { stopLoop(); },
  };
}

function client(api) {
  const { players, myId } = api;
  const byId = Object.fromEntries(players.map(p => [p.id, p]));
  let question = '', mine = '', st = null, dl = 0, myVote = -1, shown = false, lastSec = -1, celebrated = 0;
  const main = el('div', { class: 'fm' });
  const side = el('div', { class: 'side' });
  api.root.replaceChildren(main, side);
  let ringEl = null;

  const name = id => (byId[id] ? byId[id].name : '?');
  const P = id => byId[id] || { name: '?', color: '#888888' };
  const TOTAL = { reveal: T_REVEAL, answer: T_ANSWER, vote: T_VOTE };

  let blinkIv = null;
  function blink(on) {
    if (on && !blinkIv) {
      let k = false;
      blinkIv = setInterval(() => { k = !k; document.title = k ? '>> A TOI <<' : 'Faux Chiffre'; }, 700);
    } else if (!on && blinkIv) {
      clearInterval(blinkIv); blinkIv = null; document.title = 'Arcade4';
    }
  }

  const ints = a => (Array.isArray(a) ? a.filter(Number.isInteger) : []);

  function sanitize(d) {
    const s = {
      ph: ['reveal', 'answer', 'vote', 'result'].includes(d.ph) ? d.ph : 'reveal',
      game: Number.isInteger(d.game) ? d.game : 1,
      order: ints(d.order).filter(id => byId[id]),
      ready: ints(d.ready), answered: ints(d.answered), voted: ints(d.voted),
      answers: new Map(Array.isArray(d.answers) ? d.answers.filter(a => Array.isArray(a) && byId[a[0]]).map(a => [a[0], cleanAnswer(a[1])]) : []),
      civ: cleanText(d.civ, Q_MAX),
      left: Number.isFinite(d.left) ? d.left : 0,
      scores: d.scores && typeof d.scores === 'object' ? d.scores : {},
      res: null,
    };
    if (d.res && typeof d.res === 'object') {
      s.res = {
        win: ['imp', 'civ', 'cancel'].includes(d.res.win) ? d.res.win : 'cancel',
        why: cleanText(d.res.why, 80), imp: Number.isInteger(d.res.imp) ? d.res.imp : -1,
        civ: cleanText(d.res.civ, Q_MAX), impq: cleanText(d.res.impq, Q_MAX),
        votes: Array.isArray(d.res.votes) ? d.res.votes.filter(v => Array.isArray(v) && Number.isInteger(v[0]) && Number.isInteger(v[1])) : [],
      };
    }
    return s;
  }

  const iWon = r => !!r && r.win !== 'cancel' && ((r.win === 'civ') !== (r.imp === myId));

  function onPhase(prev, cur) {
    if (prev && prev.ph === cur.ph) return;
    const myTurn = cur.ph === 'answer' && cur.order.includes(myId);
    blink(myTurn);
    if (myTurn) sfx.turn();
    else if (cur.ph === 'vote') sfx.go();
    if (cur.ph === 'result' && cur.res) {
      if (cur.res.win === 'cancel') sfx.leave();
      else if (iWon(cur.res)) sfx.win();
      else sfx.lose();
    }
  }

  function msg(d) {
    if (d.k === 'q') { question = cleanText(d.q, Q_MAX); mine = ''; myVote = -1; shown = false; render(); }
    else if (d.k === 'mine') { mine = cleanAnswer(d.v); render(); }
    else if (d.k === 'st') {
      const prev = st;
      st = sanitize(d);
      dl = Date.now() + st.left;
      if (st.ph !== 'vote') myVote = -1;
      onPhase(prev, st);
      render();
      if (st.ph === 'result' && iWon(st.res) && celebrated !== st.game) { celebrated = st.game; celebrate(api.root, ['#00f0ff', '#ff2bd6', '#ffe600', '#ffffff']); }
    } else if (d.k === 'err') {
      const e = main.querySelector('.fm-err');
      if (e) e.textContent = cleanText(d.m, 80);
      sfx.leave();
    }
  }

  function flipCard() {
    const card = el('div', { class: 'flip fc-flip' + (shown ? ' open' : ''), title: 'Clique pour retourner' },
      el('div', { class: 'inner' },
        el('div', { class: 'face back' }, el('div', { class: 'q', text: '?' }), el('div', { class: 'h', text: 'Clique pour voir ta question' })),
        el('div', { class: 'face front' }, el('div', { class: 'h', text: 'Ta question' }), el('div', { class: 'w fc-q', text: question || '...' }), el('div', { class: 'h', text: 'clique pour cacher' }))));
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
      if (cls === 'prog') c.setAttribute('stroke-dasharray', String(2 * Math.PI * 27));
      svg.append(c);
    }
    return el('div', { class: 'ring' }, svg, el('span'));
  }

  function slate(id, v, cls = '') {
    const p = P(id);
    return el('div', { class: 'fc-slate ' + cls, style: { '--c': p.color } },
      el('div', { class: 'who' }, avatar(p, 'sm'), el('span', { text: p.name })),
      el('div', { class: 'val' + (v ? '' : ' none'), text: v || '?' }));
  }

  function render() {
    if (!st) return;
    const old = main.querySelector('.fm-act input');
    const keep = old ? { v: old.value, f: document.activeElement === old } : null;
    const box = el('div', { class: 'fm-box' });
    const phaseTxt = { reveal: 'Lis ta question', answer: 'Écris ton chiffre', vote: "Démasquez l'imposteur", result: 'Révélation' }[st.ph];
    ringEl = st.ph === 'result' ? null : ring();
    box.append(el('div', { class: 'fm-head' },
      el('div', { class: 'fm-phase' }, el('div', { class: 'k', text: `Manche ${st.game}` }), el('div', { class: 't', text: phaseTxt })),
      ringEl));

    const playing = st.order.includes(myId);
    if ((st.ph === 'reveal' || st.ph === 'answer') && playing) box.append(flipCard());

    if (st.ph === 'reveal') {
      const done = st.ready.includes(myId);
      const btn = el('button', { class: 'big', text: done ? 'Prêt · en attente des autres' : 'Je suis prêt', onclick: () => { sfx.blip(); api.send({ a: 'ready' }); } });
      btn.disabled = done || !playing;
      box.append(btn,
        el('div', { class: 'fm-ready' }, el('span', { text: `${st.ready.length}/${st.order.length} prêts` }),
          el('span', { class: 'avs' }, ...st.order.map(id => avatar(P(id), 'sm' + (st.ready.includes(id) ? '' : ' off'))))),
        el('div', { class: 'fm-rules' },
          el('div', {}, el('b', { text: 'LE BUT' }), "Un joueur a une autre question, proche. Personne ne sait qui, même pas lui."),
          el('div', {}, el('b', { text: 'LA RÉPONSE' }), 'Un chiffre libre : 7, 9.5, 2h30, 14/07, 50%... Les réponses sont révélées en même temps.'),
          el('div', {}, el('b', { text: 'LE DÉBAT' }), "La vraie question est affichée. Justifiez vos chiffres, l'imposteur doit bluffer."),
          el('div', {}, el('b', { text: 'LE VOTE' }), "Le plus voté est éliminé. Égalité : l'imposteur s'en sort.")));
    }

    if (st.ph === 'answer') {
      if (playing) {
        const inp = el('input', { maxlength: String(ANS_MAX), placeholder: mine ? `Envoyé : ${mine} · modifier ?` : 'Ton chiffre', autocomplete: 'off', inputmode: 'decimal' });
        inp.addEventListener('input', () => { const c = inp.value.replace(ANS_STRIP, ''); if (c !== inp.value) inp.value = c; });
        const send = () => { const v = inp.value.trim(); if (v) { sfx.blip(); api.send({ a: 'ans', text: v }); inp.value = ''; } };
        inp.addEventListener('keydown', e => { if (e.key === 'Enter') send(); });
        box.append(el('div', { class: 'fm-act' }, inp, el('button', { class: 'alt', text: mine ? 'Changer' : 'Valider', onclick: send })),
          el('div', { class: 'fm-err' }),
          el('div', { class: 'fc-keys' }, ...['-', '/', ':', '.', ',', '%', 'h', '°', '+'].map(k => el('button', {
            type: 'button', class: 'ghost small', text: k,
            onclick: () => { if (inp.value.length < ANS_MAX) inp.value += k; inp.focus(); },
          }))));
        if (mine) box.append(el('div', { class: 'fm-msg', text: `Ta réponse : ${mine}` }));
        queueMicrotask(() => { if (keep) inp.value = keep.v; if (!keep || keep.f) inp.focus(); });
      }
      box.append(el('div', { class: 'fm-ready' }, el('span', { text: `${st.answered.length}/${st.order.length} réponses` }),
        el('span', { class: 'avs' }, ...st.order.map(id => avatar(P(id), 'sm' + (st.answered.includes(id) ? '' : ' off'))))));
    }

    const r = st.ph === 'result' ? st.res : null;
    if (r) {
      const head = {
        imp: [`${name(r.imp)} s'en sort`, "L'imposteur n'a pas été démasqué · +2", '#ff2bd6'],
        civ: ['Les civils gagnent', `${name(r.imp)} était l'imposteur · +1 par civil`, '#39ff14'],
        cancel: ['Manche annulée', r.why || '', '#9a93c4'],
      }[r.win];
      box.append(el('div', { class: 'fm-res' },
        el('div', { class: 'big-txt', text: head[0], style: { color: head[2] } }),
        el('div', { class: 'sub', text: head[1] })));
    }

    if (st.ph === 'vote' || (r && r.win !== 'cancel')) {
      const civ = r ? r.civ : st.civ;
      if (civ) box.append(el('div', { class: 'fc-civq' }, el('div', { class: 'h', text: r ? 'Question des civils' : 'La question était' }), el('div', { class: 'q', text: civ })));
      if (r) box.append(el('div', { class: 'fc-civq imp' }, el('div', { class: 'h', text: "Question de l'imposteur" }), el('div', { class: 'q', text: r.impq })));
      if (st.ph === 'vote') box.append(el('div', { class: 'fm-msg', text: playing ? `Débattez, puis clique sur ton suspect · ${st.voted.length}/${st.order.length} votes` : `${st.voted.length}/${st.order.length} votes` }));
      const received = new Map();
      if (r) for (const [, t] of r.votes) received.set(t, (received.get(t) || 0) + 1);
      const grid = el('div', { class: 'fc-grid' });
      for (const id of st.order) {
        const cls = [];
        if (id === myId) cls.push('me');
        const canVote = st.ph === 'vote' && id !== myId && playing;
        if (canVote) cls.push('vote');
        if (canVote && myVote === id) cls.push('voted');
        if (r && r.imp === id) cls.push('imp');
        const card = slate(id, st.answers.get(id), cls.join(' '));
        if (st.ph === 'vote' && st.voted.includes(id)) card.append(el('span', { class: 'voted-badge', text: 'a voté' }));
        const nv = received.get(id);
        if (r && nv) card.append(el('span', { class: 'votes', text: `${nv} vote${nv > 1 ? 's' : ''}` }));
        if (canVote) {
          card.tabIndex = 0;
          const pickIt = () => { myVote = id; sfx.blip(); api.send({ a: 'vote', target: id }); render(); };
          card.addEventListener('click', pickIt);
          card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickIt(); } });
        }
        grid.append(card);
      }
      box.append(grid);
    }

    if (r) {
      if (api.isHost) box.append(el('button', { class: 'big', text: 'Manche suivante', onclick: () => api.send({ a: 'next' }) }));
      else box.append(el('div', { class: 'hint wait' }, el('span', { class: 'dots' }, el('i'), el('i'), el('i')), "En attente de l'hôte"));
    }

    main.replaceChildren(box);
    renderSide();
    tickTimer();
  }

  function renderSide() {
    if (!st) return;
    side.replaceChildren(el('div', { class: 'label', text: 'Scores' }),
      scoreboard(players, st.scores, { present: api.present(), tags: { [myId]: 'toi' } }),
      el('div', { class: 'label', text: 'Points' }),
      el('div', { class: 'keys', text: 'Imposteur démasqué : +1 par civil.' }),
      el('div', { class: 'keys', text: "Imposteur qui s'en sort : +2." }),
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
    const urgent = (st.ph === 'answer' && !mine && st.order.includes(myId)) || (st.ph === 'vote' && myVote < 0 && st.order.includes(myId));
    if (urgent && s <= 5 && s > 0 && s !== lastSec) sfx.count();
    lastSec = s;
  }
  const iv = setInterval(tickTimer, 200);

  return { msg, roster: renderSide, stop() { clearInterval(iv); blink(false); } };
}

export default {
  id: 'fauxchiffre', name: 'Faux Chiffre', min: 3, max: 8,
  desc: "Bluff : tout le monde répond par un chiffre à la même question sauf l'imposteur, qui en a une autre.",
  controls: 'Clavier ou tactile. Chiffres et - / : . , % acceptés. Mieux en vocal.',
  server, client,
};
