// Swap Seats: the front end. Plain ES module, no build step.
import * as P from './parse.js';

// ---------------------------------------------------------------- public handle
let readyResolve;
const S = {
  scene: 0, move: 'direct', busy: false, family: null, charges: [], chargesSource: '',
  calls: 0, wire: [], lastFix: [], solutionOpen: false, seed: 1,
  ghost: { phase: '' }, plant: { phase: '' }, print: { phase: 'idle' }, plan: null,
};
window.swapSeats = {
  ready: new Promise(r => { readyResolve = r; }),
  state: S,
  goto: n => goto(n),
  turn: m => turnTo(m),
  toggleSolution: f => toggleSolution(f),
  whenIdle: t => whenIdle(t),
  menu: () => openMenu(),
};

// ---------------------------------------------------------------- utilities
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = t => 1 - Math.pow(1 - t, 3);
function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
}
const SVGNS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function tween(dur, fn, ease = t => t) {
  return new Promise(res => {
    const t0 = performance.now();
    const step = now => {
      const t = Math.min(1, (now - t0) / Math.max(1, dur));
      fn(ease(t), t);
      if (t < 1) requestAnimationFrame(step); else res();
    };
    requestAnimationFrame(step);
  });
}
function anim(el, frames, opts) {
  const a = el.animate(frames, opts);
  return a.finished.catch(() => {});
}

// ---------------------------------------------------------------- paths
const APP_BASE = new URL('./', import.meta.url);
// The static copy built by server/build-static.mjs sets window.SWAP_SNAPSHOT in its index.html.
// In that snapshot mode MCP replies, the family list and the printed pages are the copy's own
// files, and the address's #<family> (not ?family=) picks the question set.
const SNAP = window.SWAP_SNAPSHOT || null;
const CONTENT_BASE = SNAP ? new URL('content/', APP_BASE)
  : APP_BASE.pathname.endsWith('/app/') ? new URL('../content/', APP_BASE) : new URL('content/', APP_BASE);
const params = new URLSearchParams(location.search);
const DEMO = params.get('demo') === '1';
const MCP_URL = 'https://exams.nswmaths.com/mcp';
const familyParam = () => (SNAP ? (location.hash.match(/^#([A-Za-z0-9-]+)$/) || [])[1] || null : new URLSearchParams(location.search).get('family'));
const SEEDS = SNAP ? SNAP.seeds : [0, 1000000];

// ---------------------------------------------------------------- stage scaling
const stage = $('#stage');
let SCALE = 1;
function fit() {
  const W = innerWidth, H = innerHeight;
  SCALE = Math.min(W / 1920, H / 1080);
  const x = Math.round((W - 1920 * SCALE) / 2), y = Math.round((H - 1080 * SCALE) / 2);
  stage.style.transform = `translate(${x}px, ${y}px) scale(${SCALE})`;
}
addEventListener('resize', fit);
fit();
function rectIn(el, ref) {
  const a = el.getBoundingClientRect(), b = ref.getBoundingClientRect();
  return { x: (a.left - b.left) / SCALE, y: (a.top - b.top) / SCALE, w: a.width / SCALE, h: a.height / SCALE };
}

// ---------------------------------------------------------------- busy + generations
let GEN = 0;
let busyN = 0;
function setBusy() {
  S.busy = busyN > 0;
  if (!S.busy && queued && S.scene === 1) {
    const q = queued;
    queued = null;
    setTimeout(() => turnTo(q), 0);
  }
}
async function asBusy(fn) {
  const g = GEN;
  busyN++; setBusy();
  try { return await fn(g); } finally { if (g === GEN) { busyN = Math.max(0, busyN - 1); setBusy(); } }
}
const alive = g => g === GEN;
function whenIdle(timeout = 60000) {
  return new Promise(res => {
    const t0 = performance.now();
    let calm = 0;
    (function poll() {
      if (!S.busy) { calm++; if (calm >= 3) return res(true); } else calm = 0;
      if (performance.now() - t0 > timeout) return res(false);
      setTimeout(poll, 40);
    })();
  });
}

// ---------------------------------------------------------------- maths rendering
function tex(t, display = false) {
  try { return window.katex.renderToString(String(t), { throwOnError: false, displayMode: display, strict: 'ignore', output: 'html' }); }
  catch { return esc(t); }
}
function md(s) {
  return s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\s][^*]*?)\*/g, '$1<i>$2</i>').replace(/`([^`]+)`/g, '<code>$1</code>');
}
function prose(str) {
  const toks = P.tokenize(str);
  const maths = [];
  let s = '';
  for (const tk of toks) {
    if (tk.sp) s += ' ';
    if (tk.t === 'math') { s += `\u0000${maths.length}\u0000`; maths.push(tk.v); }
    else s += tk.v;
  }
  return md(esc(s)).replace(/\u0000(\d+)\u0000/g, (_, i) => tex(maths[+i]));
}

// ---------------------------------------------------------------- MCP + the wire
const wireTrack = $('#wireTrack');
let rpcId = 1;
function wireAdd(tool, args) {
  const ms = h('span', { class: 'w-ms', text: '…' });
  const res = h('span', { class: 'w-res' });
  const el = h('div', { class: 'w-e pending newest' },
    h('i', { class: 'w-dot' }), h('b', { class: 'w-tool', text: tool }), h('span', { class: 'w-args', text: args }),
    h('span', { class: 'w-arrow', text: '→' }), ms, res);
  $$('.w-e.newest', wireTrack).forEach(e => e.classList.remove('newest'));
  wireTrack.append(el);
  const w = el.scrollWidth;
  el.style.maxWidth = '0px';
  anim(el, [{ maxWidth: '0px', opacity: 0 }, { maxWidth: w + 60 + 'px', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' })
    .then(() => { el.style.maxWidth = ''; });
  while (wireTrack.children.length > 14) wireTrack.firstElementChild.remove();
  const rec = { tool, args, ms: null, cached: false, result: '' };
  S.wire.push(rec);
  S.calls++;
  return {
    done(t, summary, tag) {
      el.classList.remove('pending');
      ms.textContent = `${t} ms`;
      if (summary) res.textContent = `· ${summary}`;
      if (tag) el.append(h('span', { class: 'w-tag', text: tag }));
      Object.assign(rec, { ms: t, cached: !!tag, tag: tag || '', result: summary || '' });
    },
    saved(summary) {
      el.classList.remove('pending');
      ms.replaceWith(h('span', { class: 'w-tag', text: 'saved reply' }));
      if (summary) res.textContent = `· ${summary}`;
      Object.assign(rec, { ms: null, cached: true, tag: 'saved reply', result: summary || '' });
    },
    fail(msg) {
      el.classList.remove('pending'); el.classList.add('fail');
      ms.textContent = msg || 'offline';
      Object.assign(rec, { ms: -1, result: msg || 'offline' });
    },
  };
}
// Snapshot mode: the reply the MCP gave when the copy was built, found by the server's cache key
// (server/mcp-cache.mjs paramsKey: sha256 of the canonical params, first 40 hex characters).
const snapSets = {};
function snapSet(name) {
  if (!snapSets[name]) snapSets[name] = fetch(new URL(`data/mcp/${name}.json`, APP_BASE)).then(r => (r.ok ? r.json() : {})).catch(() => ({}));
  return snapSets[name];
}
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}
async function paramsKey(p) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(p)));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
}
async function snapMcp(tool, args, summarize) {
  const entry = wireAdd(tool, P.shortArgs(tool, args));
  const p = JSON.parse(JSON.stringify({ name: tool, arguments: args }));
  const sets = await Promise.all(['menu', F && F._dir].filter(Boolean).map(snapSet));
  // no crypto.subtle outside a secure context: compare the params themselves
  const key = window.crypto && crypto.subtle ? await paramsKey(p) : null;
  const hit = key ? sets.map(s => s[key]).find(Boolean) : sets.flatMap(s => Object.values(s)).find(e => canonical(e.params) === canonical(p));
  if (!hit) { entry.fail('not saved'); throw new Error(`no saved reply for ${tool}`); }
  let summary = '';
  try { summary = summarize ? summarize(hit.text) : ''; } catch { /* no summary */ }
  entry.saved(summary);
  return { text: hit.text, ms: null, cached: true, saved: true };
}
async function mcp(tool, args, summarize) {
  if (SNAP) return snapMcp(tool, args, summarize);
  const body = JSON.stringify({ jsonrpc: '2.0', id: rpcId++, method: 'tools/call', params: { name: tool, arguments: args } });
  const entry = wireAdd(tool, P.shortArgs(tool, args));
  const t0 = performance.now();
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  const sum = text => { try { return summarize ? summarize(text) : ''; } catch { return ''; } };
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    let txt;
    try {
      const r = await fetch(MCP_URL, { method: 'POST', headers, body, signal: ctrl.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      txt = await r.text();
    } finally { clearTimeout(timer); }
    const text = P.parseSSE(txt);
    const ms = Math.round(performance.now() - t0);
    entry.done(ms, sum(text), '');
    return { text, ms, cached: false };
  } catch (e1) {
    try {
      const r = await fetch(new URL('/mcp-cache', location.href), { method: 'POST', headers, body });
      const txt = await r.text();
      if (!r.ok) throw new Error('cache HTTP ' + r.status);
      const text = P.parseSSE(txt);
      const ms = Math.round(performance.now() - t0);
      const src = r.headers.get('X-Mcp-Source');
      entry.done(ms, sum(text), src === 'live' ? 'relayed' : 'cached');
      return { text, ms, cached: src !== 'live' };
    } catch (e2) {
      entry.fail('offline');
      throw e2;
    }
  }
}

// ---------------------------------------------------------------- family
let F = null;
async function loadFamily() {
  const want = familyParam();
  const tries = [...new Set([want, 'adv-diffcalc', '_stub'].filter(Boolean))];
  for (const id of tries) {
    try {
      const r = await fetch(new URL(`${id}/family.json`, CONTENT_BASE), { cache: 'no-store' });
      if (!r.ok) continue;
      const f = await r.json();
      f._id = f.id || id;
      f._dir = id;
      f._base = new URL(`${id}/`, CONTENT_BASE);
      return f;
    } catch { /* next */ }
  }
  throw new Error('No family.json found under ' + CONTENT_BASE);
}
const MOVE_ENUM = ['hsc-style', 'reverse', 'parameter', 'show-that', 'hence', 'explain', 'error', 'decide', 'context', 'graph', 'prove', 'multiple-choice', 'combine', 'harder', 'easier', 'direct'];
const MOVE_NAMES = { direct: 'Direct', reverse: 'Reverse', parameter: 'Parameter', 'show-that': 'Show that', context: 'Context', graph: 'Graph', explain: 'Explain', error: 'Error', 'multiple-choice': 'Multiple choice', harder: 'Harder', easier: 'Easier', hence: 'Hence', decide: 'Decide', prove: 'Prove', combine: 'Combine', 'hsc-style': 'HSC style' };
const moveName = m => MOVE_NAMES[m] || m;
const TREE_NAMES = { 'multiple-choice': 'MC', parameter: 'Param', 'show-that': 'Show' };
const versionOf = m => (m === 'direct' ? F.base : (F.versions || {})[m]);
const isGreyed = m => m !== 'error' && m !== 'direct' && !versionOf(m);
const greyReason = m => (F.greyed || {})[m] || 'No version of this question was written for this move.';
function isMC(v) {
  const parts = v.parts || [];
  return v.move === 'multiple-choice' || (parts.length > 0 && parts.every(p => /^\(?[A-D]\)?\.?$/.test(String(p.label).trim())));
}
function checkArgs(v) {
  const t = v.tags || {};
  const pick = (val, list) => (list.includes(val) ? val : undefined);
  const item = {
    label: '1', marks: Math.round(v.marks || 0),
    outcomes: (v.outcomes && v.outcomes.length ? v.outcomes : [F.outcome]).slice(0, 4),
    uses: (v.uses || []).slice(0, 6),
    difficulty: pick(t.difficulty, ['easy', 'medium', 'hard']),
    demand: pick(t.demand, ['routine', 'reasoning']),
    move: pick(t.move || v.move, MOVE_ENUM) || 'direct',
    setting: pick(t.setting, ['pure', 'context', 'unfamiliar']),
    answer: pick(t.answer, ['exact', 'rounded']),
  };
  for (const k of Object.keys(item)) if (item[k] === undefined) delete item[k];
  return { course: F.course, year: 12, kind: 'topic_test', marking_guide: false, items: [item] };
}

// ---------------------------------------------------------------- split-flap board
const FLAP_CHARS = ' ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-–·%/×.';
const FLAP_N = 11;
class Flap {
  constructor() {
    this.cur = ' ';
    this.el = h('span', { class: 'flap' });
    const part = cls => { const s = h('span'); const p = h('span', { class: cls }, s); this.el.append(p); return [p, s]; };
    [this.top, this.topS] = part('half top');
    [this.bot, this.botS] = part('half bot');
    [this.ltop, this.ltopS] = part('leaf ltop');
    [this.lbot, this.lbotS] = part('leaf lbot');
    this.set(' ');
  }
  set(ch) {
    this.cur = ch;
    for (const s of [this.topS, this.botS, this.ltopS, this.lbotS]) s.textContent = ch;
  }
  async step(next, d) {
    const cur = this.cur;
    this.topS.textContent = next; this.ltopS.textContent = cur; this.lbotS.textContent = next; this.botS.textContent = cur;
    this.ltop.style.visibility = 'visible';
    await anim(this.ltop, [{ transform: 'rotateX(0deg)', filter: 'brightness(1)' }, { transform: 'rotateX(-90deg)', filter: 'brightness(.6)' }], { duration: d / 2, easing: 'ease-in' });
    this.ltop.style.visibility = 'hidden';
    this.lbot.style.visibility = 'visible';
    await anim(this.lbot, [{ transform: 'rotateX(90deg)', filter: 'brightness(1.5)' }, { transform: 'rotateX(0deg)', filter: 'brightness(1)' }], { duration: d / 2, easing: 'ease-out' });
    this.botS.textContent = next;
    this.lbot.style.visibility = 'hidden';
    this.cur = next;
  }
  async flipTo(target, delay) {
    if (target === this.cur) return;
    await sleep(delay);
    const ci = Math.max(0, FLAP_CHARS.indexOf(this.cur));
    let ti = FLAP_CHARS.indexOf(target);
    if (ti < 0) ti = 0;
    let dist = (ti - ci + FLAP_CHARS.length) % FLAP_CHARS.length;
    const steps = Math.min(dist, 4 + Math.floor(Math.random() * 4));
    for (let k = steps - 1; k >= 0; k--) {
      const ch = k === 0 ? target : FLAP_CHARS[(ti - k + FLAP_CHARS.length) % FLAP_CHARS.length];
      await this.step(ch, 64);
    }
  }
}
const board = { rows: {} };
const BOARD_KEYS = [['marks', 'MARKS'], ['difficulty', 'DIFFICULTY'], ['demand', 'DEMAND'], ['move', 'MOVE'], ['setting', 'SETTING'], ['answer', 'ANSWER']];
function buildBoard() {
  const root = $('#flaps');
  root.textContent = '';
  for (const [key, label] of BOARD_KEYS) {
    const flaps = Array.from({ length: FLAP_N }, () => new Flap());
    const row = h('div', { class: 'flaprow', 'data-key': key }, h('div', { class: 'flaplabel', text: label }), h('div', { class: 'flaps' }, flaps.map(f => f.el)));
    root.append(row);
    board.rows[key] = flaps;
  }
}
function flapText(s) {
  return String(s ?? '').toUpperCase().replace(/MULTIPLE-CHOICE/, 'MULT CHOICE').slice(0, FLAP_N).padEnd(FLAP_N, ' ');
}
async function boardShow(values) {
  const jobs = [];
  BOARD_KEYS.forEach(([key], r) => {
    const text = flapText(values[key]);
    board.rows[key].forEach((f, i) => {
      const ch = FLAP_CHARS.includes(text[i]) ? text[i] : ' ';
      jobs.push(f.flipTo(ch, r * 40 + i * 22));
    });
  });
  await Promise.all(jobs);
}
function tagsOf(v) {
  const t = v.tags || {};
  return { marks: String(v.marks), difficulty: t.difficulty, demand: t.demand, move: t.move || v.move, setting: t.setting, answer: t.answer || '–' };
}

// ---------------------------------------------------------------- odometer
class Odo {
  constructor(el) { this.el = el; this.v = null; }
  build(str) {
    this.el.textContent = '';
    const o = h('span', { class: 'odo' });
    this.strips = [];
    for (const ch of str) {
      const strip = h('span', { class: 'odo-strip' }, '0123456789'.split('').map(d => h('span', { text: d })));
      const win = h('span', { class: 'odo-win' }, h('span', { class: 'odo-ph', text: ch }), strip);
      o.append(win);
      this.strips.push(strip);
      strip.style.transform = `translateY(${-(+ch) * 1.25}em)`;
    }
    this.el.append(o);
  }
  set(n) {
    if (n == null) { this.el.textContent = ''; this.v = null; return; }
    this.build(String(n)); this.v = n;
  }
  async roll(n, dur = 760) {
    if (n == null) { this.set(null); return; }
    if (this.v == null || String(this.v).length !== String(n).length) { this.set(n); return anim(this.el, [{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }], { duration: 300 }); }
    if (n === this.v) return;
    const from = String(this.v), to = String(n);
    this.v = n;
    await Promise.all(this.strips.map((s, i) => {
      const a = -(+from[i]) * 1.25, b = -(+to[i]) * 1.25;
      s.style.transform = `translateY(${b}em)`;
      if (a === b) return null;
      return anim(s, [{ transform: `translateY(${a}em)` }, { transform: `translateY(${b}em)` }], { duration: dur, easing: 'cubic-bezier(.3,1.55,.45,1)' });
    }));
  }
}

// ---------------------------------------------------------------- the question view and its morph
const LINE_H = 46;
function versionRows(v) {
  const parts = v.parts || [];
  const mc = isMC(v);
  const rows = [{
    key: 'stem', kind: 'stem', label: '', tokens: P.tokenize(v.stem),
    marks: !parts.length || mc ? v.marks : null,
    lines: parts.length && !mc ? 0 : (v.answerLines || 0),
    fig: v.diagram ? new URL(v.diagram, F._base).href : null,
  }];
  if (parts.length) {
    const sum = parts.reduce((s, p) => s + (p.marks || 0), 0) || parts.length;
    parts.forEach(p => {
      rows.push({
        key: 'p:' + p.label, kind: mc ? 'option' : 'part',
        label: mc ? String(p.label).replace(/[().]/g, '') + '.' : p.label,
        tokens: P.tokenize(p.text), marks: mc ? null : (p.marks ?? null),
        lines: mc || !v.answerLines ? 0 : Math.max(1, Math.round(v.answerLines * (p.marks || 1) / sum)),
        fig: null,
      });
    });
  }
  return rows;
}
function makeEntry(tk, filled = true) {
  const el = h('span', { class: 'tok ' + (tk.t === 'math' ? 'm' : 't') });
  if (filled) { if (tk.t === 'math') el.innerHTML = tex(tk.v); else el.textContent = tk.v; }
  return { tok: tk, el, sp: null };
}
function insertEntry(container, e, after) {
  const frag = document.createDocumentFragment();
  if (e.tok.sp) { e.sp = document.createTextNode(' '); frag.append(e.sp); }
  frag.append(e.el);
  const ref = after ? after.el.nextSibling : container.firstChild;
  container.insertBefore(frag, ref);
}
function removeEntry(e) { e.el.remove(); if (e.sp) e.sp.remove(); }
function fixSpace(container, e, want) {
  if (want && !e.sp) { e.sp = document.createTextNode(' '); container.insertBefore(e.sp, e.el); }
  else if (!want && e.sp) { e.sp.remove(); e.sp = null; }
}

class QView {
  constructor(root) {
    this.root = root;
    root.textContent = '';
    this.q = h('div', { class: 'q' });
    this.headOdo = new Odo(h('span'));
    this.unit = h('span', { text: 'marks' });
    this.head = h('div', { class: 'q-head' }, h('b', { text: `Question ${F.questionNumber || 7}` }),
      h('span', { class: 'unitwrap' }, '(', this.headOdo.el, ' ', this.unit, ')'));
    this.rowsEl = h('div', { class: 'q-rows' });
    this.q.append(this.head, this.rowsEl, h('div', { class: 'q-end', text: `End of Question ${F.questionNumber || 7}` }));
    root.append(this.q);
    this.rows = [];
    this.caret = h('span', { class: 'caret' });
    this.v = null;
  }
  makeRow(r) {
    const el = h('div', { class: 'q-row kind-' + r.kind });
    const row = {
      key: r.key, kind: r.kind, label: r.label, tokens: [], marks: null, lines: 0, fig: null,
      el, lblEl: h('div', { class: 'q-lbl', text: r.label }), textEl: h('div', { class: 'q-text' }),
      markEl: h('div', { class: 'q-mark' }), figEl: h('div', { class: 'q-fig' }), linesEl: h('div', { class: 'q-lines' }),
      entries: [],
    };
    row.odo = new Odo(row.markEl);
    el.append(row.lblEl, row.textEl, row.markEl, row.figEl, row.linesEl);
    return row;
  }
  render(v) {
    this.v = v;
    this.headOdo.set(v.marks);
    this.unit.textContent = v.marks === 1 ? 'mark' : 'marks';
    this.rowsEl.textContent = '';
    this.rows = versionRows(v).map(r => {
      const row = this.makeRow(r);
      row.entries = r.tokens.map(tk => makeEntry(tk));
      let prev = null;
      for (const e of row.entries) { insertEntry(row.textEl, e, prev); prev = e; }
      row.tokens = r.tokens;
      row.odo.set(r.marks); row.marks = r.marks;
      this.setLinesNow(row, r.lines);
      if (r.fig) this.setFigNow(row, r.fig);
      this.rowsEl.append(row.el);
      return row;
    });
  }
  setLinesNow(row, n) {
    row.linesEl.textContent = '';
    for (let i = 0; i < n; i++) row.linesEl.append(h('div', { class: 'ln' }));
    row.linesEl.style.height = n * LINE_H + 'px';
    row.lines = n;
  }
  setFigNow(row, src) {
    row.figEl.textContent = '';
    row.fig = src;
    if (src) row.figEl.append(h('img', { src, alt: 'Diagram' }));
  }
  async setLines(row, n) {
    const el = row.linesEl;
    const cur = el.children.length;
    if (n === cur) return;
    row.lines = n;
    const gone = [];
    if (n > cur) {
      for (let i = cur; i < n; i++) {
        const ln = h('div', { class: 'ln' });
        el.append(ln);
        anim(ln, [{ transform: 'scaleX(0)', opacity: 0.2 }, { transform: 'scaleX(1)', opacity: 1 }], { duration: 520, delay: 120 + (i - cur) * 110, easing: 'cubic-bezier(.3,.7,.25,1)', fill: 'backwards' });
      }
    } else {
      [...el.children].slice(n).reverse().forEach((ln, i) => {
        gone.push(ln);
        anim(ln, [{ transform: 'scaleX(1)', opacity: 1 }, { transform: 'scaleX(0)', opacity: 0 }], { duration: 300, delay: i * 80, easing: 'ease-in', fill: 'forwards' });
      });
    }
    const dur = 560 + Math.abs(n - cur) * 90;
    el.style.height = n * LINE_H + 'px';
    await anim(el, [{ height: cur * LINE_H + 'px' }, { height: n * LINE_H + 'px' }], { duration: dur, delay: n > cur ? 0 : Math.min(240, gone.length * 60), easing: 'cubic-bezier(.45,0,.2,1)', fill: 'backwards' });
    gone.forEach(g => g.remove());
  }
  async setMark(row, marks) {
    if (marks === row.marks) return;
    const was = row.marks;
    row.marks = marks;
    if (was == null) { row.odo.set(marks); await anim(row.markEl, [{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }], { duration: 380 }); return; }
    if (marks == null) { await anim(row.markEl, [{ opacity: 1 }, { opacity: 0 }], { duration: 260 }); row.odo.set(null); return; }
    await row.odo.roll(marks);
  }
  async setFig(row, src) {
    if (src === row.fig) return;
    const old = row.figEl.firstElementChild;
    row.fig = src;
    if (old) {
      const hgt = row.figEl.offsetHeight;
      await anim(row.figEl, [{ height: hgt + 'px', opacity: 1 }, { height: '0px', opacity: 0 }], { duration: 380, easing: 'cubic-bezier(.4,0,.2,1)' });
      row.figEl.textContent = '';
    }
    if (!src) return;
    const img = h('img', { src, alt: 'Diagram' });
    await new Promise(r => { img.onload = r; img.onerror = r; setTimeout(r, 2500); });
    row.figEl.append(img);
    const hgt = row.figEl.offsetHeight;
    anim(row.figEl, [{ height: '0px' }, { height: hgt + 'px' }], { duration: 520, easing: 'cubic-bezier(.3,.8,.25,1)' });
    await anim(img, [{ clipPath: 'inset(0 0 100% 0)', opacity: 0.4 }, { clipPath: 'inset(0 0 0% 0)', opacity: 1 }], { duration: 950, delay: 160, easing: 'cubic-bezier(.4,0,.3,1)', fill: 'backwards' });
  }
  caretAfter(row, e) {
    if (e) row.textEl.insertBefore(this.caret, e.el.nextSibling);
    else row.textEl.insertBefore(this.caret, row.textEl.firstChild);
  }
  async backspace(row, e, sp) {
    this.caretAfter(row, e);
    if (e.tok.t === 'math') {
      await anim(e.el, [{ opacity: 1, clipPath: 'inset(-20% 0 -20% 0)' }, { opacity: 0.2, clipPath: 'inset(-20% 0 -20% 100%)' }], { duration: Math.max(40, sp.del * 4), easing: 'linear' });
    } else {
      const v = e.tok.v;
      await tween(v.length * sp.del, p => { e.el.textContent = v.slice(0, Math.round((1 - p) * v.length)); });
    }
    removeEntry(e);
  }
  async typeIn(row, e, sp) {
    this.caretAfter(row, e);
    if (e.tok.t === 'math') {
      e.el.innerHTML = tex(e.tok.v);
      const w = Math.max(1, e.tok.v.length);
      await anim(e.el, [{ clipPath: 'inset(-25% 100% -25% 0)' }, { clipPath: 'inset(-25% -4% -25% 0)' }], { duration: clamp(w * sp.ch * 0.8, 60, 520), easing: 'linear' });
    } else {
      const v = e.tok.v;
      await tween(v.length * sp.ch, p => { e.el.textContent = v.slice(0, Math.ceil(p * v.length)); });
    }
  }
  async morphTokens(row, B, sp) {
    const ops = P.diffTokens(row.entries.map(e => e.tok), B);
    const out = [];
    let anchor = null;
    let i = 0;
    while (i < ops.length) {
      const op = ops[i];
      if (op.op === 'eq') {
        const e = row.entries[op.a];
        const nt = B[op.b];
        if (!!e.tok.sp !== !!nt.sp) fixSpace(row.textEl, e, nt.sp && out.length > 0);
        e.tok = nt; out.push(e); anchor = e; i++;
        continue;
      }
      const dels = [], ins = [];
      while (i < ops.length && ops[i].op !== 'eq') {
        if (ops[i].op === 'del') dels.push(row.entries[ops[i].a]); else ins.push(B[ops[i].b]);
        i++;
      }
      for (const e of dels.slice().reverse()) await this.backspace(row, e, sp);
      for (const tk of ins) {
        const e = makeEntry({ ...tk, sp: tk.sp && (out.length > 0) }, false);
        insertEntry(row.textEl, e, anchor);
        await this.typeIn(row, e, sp);
        out.push(e); anchor = e;
      }
    }
    row.entries = out;
    row.tokens = B;
    this.caret.remove();
  }
  async removeRow(row, sp) {
    for (const e of row.entries.slice().reverse()) await this.backspace(row, e, sp);
    this.caret.remove();
    const hgt = row.el.offsetHeight;
    await anim(row.el, [{ height: hgt + 'px', opacity: 1, marginBottom: '14px' }, { height: '0px', opacity: 0, marginBottom: '0px' }], { duration: 320, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
    row.el.remove();
  }
  async morphTo(v, { fast = false } = {}) {
    const old = this.rows;
    const next = versionRows(v);
    // speed: share a fixed budget over every character that changes
    let insC = 0, delC = 0;
    const oldBy = new Map(old.map(r => [r.key, r]));
    const nextKeys = new Set(next.map(r => r.key));
    for (const nr of next) {
      const or = oldBy.get(nr.key);
      const ops = P.diffTokens(or ? or.entries.map(e => e.tok) : [], nr.tokens);
      for (const op of ops) {
        if (op.op === 'ins') insC += nr.tokens[op.b].t === 'math' ? 5 : nr.tokens[op.b].v.length + 1;
        if (op.op === 'del') delC += or.entries[op.a].tok.t === 'math' ? 3 : or.entries[op.a].tok.v.length + 1;
      }
    }
    for (const r of old) if (!nextKeys.has(r.key)) for (const e of r.entries) delC += e.tok.v.length;
    const k = fast ? 0.55 : 1;
    const sp = { ch: clamp((1500 * k) / Math.max(1, insC), 6, 30), del: clamp((400 * k) / Math.max(1, delC), 2, 10) };

    const head = this.headOdo.roll(v.marks);
    setTimeout(() => { this.unit.textContent = v.marks === 1 ? 'mark' : 'marks'; }, 380);
    const pend = [head];
    for (const r of old) if (!nextKeys.has(r.key)) await this.removeRow(r, sp);
    const result = [];
    let prevEl = null;
    for (const nr of next) {
      let row = oldBy.get(nr.key);
      if (row && row.kind !== nr.kind) { await this.removeRow(row, sp); row = null; }
      if (!row) {
        row = this.makeRow(nr);
        this.rowsEl.insertBefore(row.el, prevEl ? prevEl.nextSibling : this.rowsEl.firstChild);
        anim(row.lblEl, [{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
      } else if (row.label !== nr.label) {
        row.lblEl.textContent = nr.label; row.label = nr.label;
      }
      pend.push(this.setLines(row, nr.lines));
      pend.push(this.setMark(row, nr.marks));
      if (nr.key === 'stem') pend.push(this.setFig(row, nr.fig));
      await this.morphTokens(row, nr.tokens, sp);
      result.push(row);
      prevEl = row.el;
    }
    this.rows = result;
    await Promise.all(pend);
    this.v = v;
  }
}

// ---------------------------------------------------------------- pens
function makePen(kind) {
  const s = svg('svg', { width: 60, height: 270, viewBox: '0 0 60 270' });
  const g = svg('g', { transform: `rotate(${kind === 'biro' ? 26 : 31} 30 262)` });
  if (kind === 'biro') {
    g.append(
      svg('path', { d: 'M30 262 L25.5 236 L34.5 236 Z', fill: '#b9b4aa' }),
      svg('circle', { cx: 30, cy: 261, r: 1.6, fill: '#1d3a9e' }),
      svg('rect', { x: 24, y: 206, width: 12, height: 31, rx: 2, fill: '#d9d4c9', stroke: '#8e887d', 'stroke-width': 0.8 }),
      svg('rect', { x: 21.5, y: 26, width: 17, height: 182, rx: 3, fill: 'rgba(235,236,240,.78)', stroke: 'rgba(90,90,100,.55)', 'stroke-width': 1 }),
      svg('rect', { x: 28.4, y: 34, width: 3.2, height: 172, fill: '#1d3a9e', opacity: 0.85 }),
      svg('rect', { x: 26, y: 30, width: 2, height: 176, fill: 'rgba(255,255,255,.7)' }),
      svg('rect', { x: 21, y: 0, width: 18, height: 30, rx: 4, fill: '#1d3a9e' }),
      svg('rect', { x: 36, y: 8, width: 4, height: 60, rx: 2, fill: '#16307f' }),
    );
  } else {
    g.append(
      svg('path', { d: 'M30 263 L24 246 L36 246 Z', fill: '#d2271c' }),
      svg('path', { d: 'M22 248 L19 222 L41 222 L38 248 Z', fill: '#e8e3d8', stroke: '#9b958a', 'stroke-width': 0.8 }),
      svg('rect', { x: 15, y: 40, width: 30, height: 184, rx: 7, fill: '#f1ede4', stroke: '#a39d92', 'stroke-width': 1 }),
      svg('rect', { x: 15, y: 120, width: 30, height: 30, fill: '#d2271c' }),
      svg('rect', { x: 19, y: 46, width: 4, height: 170, rx: 2, fill: 'rgba(255,255,255,.8)' }),
      svg('rect', { x: 14, y: 0, width: 32, height: 46, rx: 8, fill: '#d2271c' }),
      svg('rect', { x: 41, y: 6, width: 6, height: 70, rx: 3, fill: '#a11a12' }),
    );
  }
  s.append(g);
  const el = h('div', { class: 'pen' });
  el.append(s);
  return {
    el,
    at(x, y) { el.style.transform = `translate(${x - 30}px, ${y - 262}px)`; },
    show() { el.classList.add('on'); },
    hide() { el.classList.remove('on'); },
  };
}
const sheet = $('#sheet');
const pens = {};
function pen(kind) {
  if (!pens[kind] || !pens[kind].el.isConnected) { pens[kind] = makePen(kind); $('#sheetHolder').append(pens[kind].el); }
  return pens[kind];
}
async function inkWrite(el, { dur, penKind = 'biro', usePen = true } = {}) {
  el.classList.remove('hidden-ink');
  el.style.visibility = 'visible';
  const r = rectIn(el, sheet);
  const d = dur || clamp(r.w * 2.0, 380, 1300);
  const p = usePen ? pen(penKind) : null;
  if (p) { p.at(r.x, r.y + r.h * 0.78); p.show(); }
  el.style.clipPath = 'inset(-40% 100% -40% -6%)';
  await tween(d, t => {
    el.style.clipPath = `inset(-40% ${(1 - t) * 100}% -40% -6%)`;
    if (p) p.at(r.x + r.w * t, r.y + r.h * 0.74 + Math.sin(t * 46) * 2.4 - Math.sin(t * 9) * 3);
  }, t => t);
  el.style.clipPath = '';
}
async function inkErase(el, dur = 280) {
  await tween(dur, t => { el.style.clipPath = `inset(-40% ${t * 100}% -40% -6%)`; });
  el.style.visibility = 'hidden';
  el.style.clipPath = '';
}

// hand-drawn ellipse around a box (sheet or element coordinates)
function ellipsePath(cx, cy, rx, ry, seed = 1) {
  const pts = [];
  let s = seed * 9301;
  const rnd = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
  const start = Math.PI * (1.05 + rnd() * 0.1);
  const turns = 1.12;
  const n = 46;
  const tilt = (rnd() - 0.5) * 0.08;
  for (let i = 0; i <= n; i++) {
    const a = start + (i / n) * Math.PI * 2 * turns;
    const j = 1 + (rnd() - 0.5) * 0.05 + (i / n) * 0.06;
    const x = cx + Math.cos(a) * rx * j;
    const y = cy + Math.sin(a) * ry * j;
    pts.push([x + (y - cy) * tilt, y - (x - cx) * tilt]);
  }
  return smooth(pts);
}
function smooth(pts) {
  if (!pts.length) return '';
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += ` Q${pts[i][0].toFixed(1)},${pts[i][1].toFixed(1)} ${mx.toFixed(1)},${my.toFixed(1)}`;
  }
  const l = pts[pts.length - 1];
  d += ` L${l[0].toFixed(1)},${l[1].toFixed(1)}`;
  return d;
}
async function drawPath(path, dur) {
  const len = path.getTotalLength();
  path.style.strokeDasharray = `${len}`;
  path.style.strokeDashoffset = `${len}`;
  await tween(dur, t => { path.style.strokeDashoffset = `${len * (1 - t)}`; }, easeInOut);
  path.style.strokeDasharray = '';
  path.style.strokeDashoffset = '';
}
const inkSvg = $('#ink');
function inkClear() { inkSvg.textContent = ''; $$('.note, .score', sheet).forEach(n => n.remove()); }
async function circleBox(r, { dur = 520, seed = 3 } = {}) {
  const p = svg('path', { class: 'stroke', d: ellipsePath(r.x + r.w / 2, r.y + r.h / 2, r.w / 2 + 24, r.h / 2 + 14, seed) });
  inkSvg.append(p);
  await drawPath(p, dur);
  return p;
}
async function tickAt(x, y) {
  const p = svg('path', { class: 'tick', d: `M${x - 10},${y - 2} L${x - 2},${y + 8} L${x + 14},${y - 14}` });
  inkSvg.append(p);
  await drawPath(p, 200);
}
async function noteAt(x, y, html, { maxWidth = 330, penKind = 'marker' } = {}) {
  const n = h('div', { class: 'note', html });
  n.style.left = x + 'px'; n.style.top = y + 'px'; n.style.maxWidth = maxWidth + 'px';
  n.style.visibility = 'hidden';
  sheet.append(n);
  await inkWrite(n, { penKind, dur: clamp(n.offsetWidth * 2.2, 500, 1500) });
  pen(penKind).hide();
  return n;
}
async function scoreAt(awarded, total) {
  const s = h('div', { class: 'score', html: `${awarded}<span style="font-size:.7em">/</span>${total}` });
  sheet.append(s);
  s.style.visibility = 'hidden';
  await inkWrite(s, { penKind: 'marker', dur: 420 });
  const sv = svg('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none' });
  const p = svg('path', { d: ellipsePath(50, 50, 48, 46, 7), 'vector-effect': 'non-scaling-stroke' });
  sv.append(p); s.append(sv);
  await drawPath(p, 420);
  pen('marker').hide();
}

// ---------------------------------------------------------------- caption
const captionEl = $('#caption');
function caption(kicker, text) {
  captionEl.innerHTML = `<em>${esc(kicker)}</em><span>${prose(text)}</span>`;
  anim(captionEl, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 380, easing: 'ease-out' });
}

// ---------------------------------------------------------------- scene 1: dial
const dial = { angles: {}, angle: 0, labels: {}, ticks: {} };
const SWEEP = 300;
const LABEL_R = 170;
function buildDial() {
  const order = F.moveOrder;
  const n = order.length;
  const labels = $('#dialLabels');
  const ticks = $('#dialTicks');
  labels.textContent = ''; ticks.textContent = '';
  ticks.append(svg('circle', { class: 'arc', cx: 0, cy: 0, r: 150 }));
  const cx = 332, cy = 210;
  // minor ticks
  for (let i = 0; i < (n - 1) * 3 + 1; i++) {
    const a = (-SWEEP / 2 + i * SWEEP / ((n - 1) * 3)) * Math.PI / 180;
    if (i % 3 === 0) continue;
    ticks.append(svg('line', { class: 'minor', x1: Math.sin(a) * 136, y1: -Math.cos(a) * 136, x2: Math.sin(a) * 143, y2: -Math.cos(a) * 143 }));
  }
  order.forEach((m, i) => {
    const deg = -SWEEP / 2 + i * SWEEP / (n - 1);
    dial.angles[m] = deg;
    const a = deg * Math.PI / 180;
    const s = Math.sin(a), c = Math.cos(a);
    const tk = svg('line', { x1: s * 131, y1: -c * 131, x2: s * 152, y2: -c * 152 });
    if (isGreyed(m)) tk.classList.add('dim');
    ticks.append(tk);
    dial.ticks[m] = tk;
    const b = h('button', { class: 'dl', 'data-testid': `dial-move-${m}`, 'data-move': m, text: moveName(m) });
    if (isGreyed(m)) b.classList.add('dim');
    if (m === 'error') b.classList.add('portal');
    b.style.left = (cx + s * LABEL_R) + 'px';
    b.style.top = (cy - c * LABEL_R) + 'px';
    b.style.transform = `translate(${-50 + 50 * clamp(s * 2.4, -1, 1)}%, ${-50 - 50 * clamp(c * 1.3, -1, 1)}%)`;
    b.addEventListener('click', () => turnTo(m));
    b.addEventListener('mouseenter', () => showTip(m, b));
    b.addEventListener('mouseleave', hideTip);
    labels.append(b);
    dial.labels[m] = b;
  });
  setKnob(dial.angles[S.move] ?? dial.angles[order[0]]);
  markDial(S.move);
}
function setKnob(deg) { dial.angle = deg; $('#knob').style.transform = `rotate(${deg}deg)`; }
function markDial(m) {
  for (const [k, b] of Object.entries(dial.labels)) b.classList.toggle('on', k === m);
  for (const [k, t] of Object.entries(dial.ticks)) t.classList.toggle('on', k === m);
}
function showTip(m, b) {
  if (!isGreyed(m) && m !== 'error') return;
  const tip = $('#dialTip');
  tip.innerHTML = m === 'error'
    ? `<b>Spot the error</b>This move is a scene of its own: it opens the Ghost Student.`
    : `<b>${esc(moveName(m))} · not used here</b>${prose(greyReason(m))}`;
  const r = rectIn(b, $('#dial'));
  const left = clamp(r.x + r.w / 2 - 150, 0, 664 - 300);
  tip.style.left = left + 'px';
  tip.style.top = Math.max(-90, r.y - tip.offsetHeight - 12) + 'px';
  tip.classList.add('on');
}
function hideTip() { $('#dialTip').classList.remove('on'); }
function pass(m) {
  const b = dial.labels[m];
  if (!b) return;
  b.classList.add('pass');
  setTimeout(() => b.classList.remove('pass'), 160);
}
async function rotateDial(to, { bouncy = false } = {}) {
  const order = F.moveOrder;
  const fromIdx = order.reduce((best, m, i) => (Math.abs(dial.angles[m] - dial.angle) < Math.abs(dial.angles[order[best]] - dial.angle) ? i : best), 0);
  const toIdx = order.indexOf(to);
  if (toIdx < 0) return;
  const dir = Math.sign(toIdx - fromIdx);
  let idx = fromIdx;
  let at = dial.angle;
  // quick detents through every stop on the way, then a spring onto the last
  while (idx + dir !== toIdx && dir !== 0) {
    idx += dir;
    const target = dial.angles[order[idx]];
    const a0 = at;
    await tween(64, t => setKnob(lerp(a0, target, t)), easeInOut);
    at = target; setKnob(at);
    pass(order[idx]);
    await sleep(16);
  }
  const target = dial.angles[to];
  const a0 = at;
  const zeta = bouncy ? 0.26 : 0.42, w = 2 * Math.PI * (bouncy ? 3.6 : 4.4);
  const wd = w * Math.sqrt(1 - zeta * zeta);
  const dur = bouncy ? 900 : 560;
  await tween(dur, (_, t) => {
    const time = t * dur / 1000;
    const env = Math.exp(-zeta * w * time);
    const x = env * (Math.cos(wd * time) + (zeta * w / wd) * Math.sin(wd * time));
    setKnob(target + (a0 - target) * x);
  });
  setKnob(target);
  pass(to);
}
async function nudgeKnob() {
  const a = dial.angle;
  await tween(320, (_, t) => setKnob(a + Math.sin(t * Math.PI * 4) * 3.5 * (1 - t)));
  setKnob(a);
}

// recipe card
const recipeEl = $('#recipe');
const recipeCache = {};
function cardIn(card) {
  const old = $$('.card', recipeEl);
  recipeEl.append(card);
  anim(card, [{ transform: 'translate(46px, -10px) rotate(2.4deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 460, easing: 'cubic-bezier(.2,.9,.25,1)' });
  old.forEach(o => anim(o, [{ transform: 'none', opacity: 1 }, { transform: 'translate(-24px, 34px) rotate(-3deg)', opacity: 0 }], { duration: 380, easing: 'ease-in', fill: 'forwards' }).then(() => o.remove()));
}
function cardIntro() {
  const c = h('div', { class: 'card' },
    h('div', { class: 'card-tab' }, 'Recipe', h('span', { text: 'transform_question' })),
    h('h3', { class: 'card-title', text: 'One question, fifteen ways to ask it' }),
    h('div', { class: 'card-intro', html: SNAP
      ? 'Turn the dial. Each stop shows the MCP\'s <b>recipe</b> for that move and its <b>check_exam</b> reply on the new version\'s tags, both saved when this copy was made. The question then rewrites itself.'
      : 'Turn the dial. Each stop asks the MCP for that move\'s <b>recipe</b> and runs <b>check_exam</b> on the new version\'s tags, live. The question then rewrites itself.' }));
  cardIn(c);
}
function cardWriting(move) {
  const path = 'M4,52 C40,18 62,80 98,46 S150,10 180,50 S240,84 270,44 S330,12 360,52 S420,80 452,40 S520,20 560,56';
  const c = h('div', { class: 'card' },
    h('div', { class: 'card-tab' }, 'Recipe', h('span', { text: `transform_question · ${move}` })),
    h('h3', { class: 'card-title', text: moveName(move) }),
    h('div', { class: 'card-writing', html: `<svg viewBox="0 0 570 100"><path d="${path}"/></svg><div class="wt-label">${SNAP ? 'reading the saved reply…' : 'asking the MCP…'}</div>` }),
    h('div', { class: 'card-check pending' }, h('span', { class: 'ck-mark', text: '…' }), h('span', { class: 'ck-tool', text: 'check_exam' }), h('span', { class: 'ck-v', text: 'checking the tags…' })));
  cardIn(c);
  return c;
}
function cardShow(move, recipe, check) {
  const r = recipe || { title: moveName(move), subtitle: '', steps: [], summary: 'Recipe unavailable: the MCP did not answer.' };
  const title = h('h3', { class: 'card-title' }, r.title);
  if (r.subtitle) title.append(h('em', { text: r.subtitle }));
  const body = r.steps && r.steps.length
    ? h('ol', { class: 'card-steps' }, r.steps.slice(0, 5).map(s => h('li', { html: prose(shortStep(s)) })))
    : h('div', { class: 'card-summary', html: prose(r.summary || '') });
  const ck = h('div', { class: 'card-check' });
  if (!check) {
    ck.classList.add('pending');
    ck.append(h('span', { class: 'ck-mark', text: '?' }), h('span', { class: 'ck-tool', text: 'check_exam' }), h('span', { class: 'ck-v', text: 'no reply' }));
  } else {
    const fixes = P.parseFix(check);
    if (fixes.length) {
      ck.classList.add('flag');
      ck.append(h('span', { class: 'ck-mark', text: '!' }), h('span', { class: 'ck-tool', text: 'check_exam' }), h('span', { class: 'ck-v', html: prose(fixes[0].replace(/\s*That is outside.*$/, '')) }));
    } else {
      ck.append(h('span', { class: 'ck-mark', text: '✓' }), h('span', { class: 'ck-tool', text: 'check_exam' }), h('span', { class: 'ck-v', text: P.checkVerdict(check) }));
    }
  }
  const c = h('div', { class: 'card' },
    h('div', { class: 'card-tab' }, 'Recipe', h('span', { text: move === 'direct' ? 'the base question' : `transform_question · ${move}` })),
    title, body, ck);
  cardIn(c);
}
function shortStep(s) {
  // first clause of a step, cut outside $maths$: "Choose which input to hide (a value, ...)" -> "Choose which input to hide"
  let depth = 0, inMath = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '$') inMath = !inMath;
    if (inMath) continue;
    if (i >= 18 && depth === 0 && (ch === '(' || ch === ':' || ch === ';' || (ch === '.' && s[i + 1] === ' ') || (ch === ',' && i > 52))) {
      return s.slice(0, i).replace(/[\s,]+$/, '') + (ch === '(' || ch === ':' || ch === ',' ? '…' : '.');
    }
  }
  return s;
}
const DIRECT_RECIPE = { title: 'direct', subtitle: 'the plain form', steps: [], summary: 'Every recipe starts here: the question asked straight, with no twist. The MCP has no "direct" move to fetch; check_exam still checks it.' };

// family tree
const tree = { nodes: new Map() };
function treeWires() {
  const wires = $('#treeWires');
  wires.textContent = '';
  const nodes = [...tree.nodes.values()];
  if (nodes.length < 2) return;
  const ref = $('#tree');
  const root = rectIn(nodes[0].querySelector('.tn-page'), ref);
  const kids = nodes.slice(1).map(n => rectIn(n.querySelector('.tn-page'), ref));
  const busY = root.y - 10;
  const rx = root.x + root.w / 2;
  let d = `M${rx},${root.y} L${rx},${busY} L${kids[kids.length - 1].x + kids[kids.length - 1].w / 2},${busY}`;
  for (const k of kids) d += ` M${k.x + k.w / 2},${busY} L${k.x + k.w / 2},${k.y}`;
  wires.append(svg('path', { d }));
}
function treeMark(move) { for (const [m, n] of tree.nodes) n.classList.toggle('cur', m === move); }
async function treeAdd(move, qEl, { fly = true } = {}) {
  let node = tree.nodes.get(move);
  if (node) {
    const inner = node.querySelector('.tn-inner');
    inner.textContent = ''; inner.append(qEl.cloneNode(true));
    treeMark(move);
    return;
  }
  const inner = h('div', { class: 'tn-inner paper' }, qEl.cloneNode(true));
  node = h('div', { class: 'tn' + (move === 'direct' ? ' root' : ''), 'data-move': move },
    h('div', { class: 'tn-page paper' }, inner), h('div', { class: 'tn-lbl', text: TREE_NAMES[move] || moveName(move) }));
  node.style.visibility = 'hidden';
  $('#treeNodes').append(node);
  tree.nodes.set(move, node);
  treeWires();
  if (fly && !DEMO_SKIP_FLY) {
    const from = rectIn(sheet, stage);
    const to = rectIn(node.querySelector('.tn-page'), stage);
    const flyer = h('div', { class: 'flyer paper' }, h('div', { class: 'tn-inner' }, qEl.cloneNode(true)));
    flyer.style.left = from.x + 'px'; flyer.style.top = from.y + 'px';
    flyer.style.width = '852px'; flyer.style.height = (72 / 0.0634) + 'px';
    stage.append(flyer);
    const s = to.w / 852;
    busyN++; setBusy();
    const g = GEN;
    await anim(flyer, [
      { transform: 'translate(0,0) scale(1)', opacity: 0 },
      { transform: 'translate(10px,-8px) scale(.94)', opacity: 0.9, offset: 0.16 },
      { transform: `translate(${to.x - from.x}px, ${to.y - from.y}px) scale(${s})`, opacity: 1 },
    ], { duration: 760, easing: 'cubic-bezier(.45,0,.2,1)' });
    if (g === GEN) { busyN = Math.max(0, busyN - 1); setBusy(); }
    flyer.remove();
  }
  node.style.visibility = '';
  treeMark(move);
}
const DEMO_SKIP_FLY = false;

// stamp
const stampEl = $('#stamp');
async function stampSlam(ext, fixLine) {
  $('#stampTop').textContent = `${ext.course.toUpperCase()} CONTENT`;
  const what = (fixLine.match(/uses\s+(.+?)\s*\(/) || [])[1];
  $('#stampCode').innerHTML = `${esc(ext.code)}${what ? `<small>${esc(what)}</small>` : ''}`;
  const base = 'translate(-50%, -50%) rotate(-13deg)';
  // land on the answer space, below the question text
  const stem = $('.q-row.kind-stem .q-text', sheet);
  const below = stem ? rectIn(stem, sheet) : null;
  stampEl.style.top = below ? clamp(below.y + below.h + 150, 330, 620) + 'px' : '42%';
  stampEl.style.opacity = '1';
  await anim(stampEl, [
    { transform: `${base} scale(2.6)`, opacity: 0 },
    { transform: `${base} scale(1.6)`, opacity: 0.5, offset: 0.5 },
    { transform: `${base} scale(0.94)`, opacity: 1, offset: 0.86 },
    { transform: `${base} scale(1)`, opacity: 1 },
  ], { duration: 300, easing: 'cubic-bezier(.6,0,1,.6)' });
  anim($('#sheetHolder'), [
    { transform: 'none' }, { transform: 'translate(-9px, 5px) rotate(-.45deg)' }, { transform: 'translate(8px, -4px) rotate(.4deg)' },
    { transform: 'translate(-5px, 2px) rotate(-.2deg)' }, { transform: 'translate(3px, -1px)' }, { transform: 'none' },
  ], { duration: 460, easing: 'ease-out' });
  await sleep(460);
}
async function stampLift() {
  await anim(stampEl, [{ opacity: 1, transform: 'translate(-50%, -50%) rotate(-13deg) scale(1)' }, { opacity: 0, transform: 'translate(-50%, -54%) rotate(-11deg) scale(1.08)' }], { duration: 420, easing: 'ease-in', fill: 'forwards' });
  stampEl.style.opacity = '0';
  stampEl.getAnimations().forEach(a => a.cancel());
}

// model solution
function renderSolution(v) {
  $('#solQ').textContent = `Question ${F.questionNumber || 7} · ${moveName(v.move || 'direct')}`;
  const box = $('#solLines');
  box.textContent = '';
  (v.solution || []).forEach(s => box.append(h('div', { class: 'sol-line' }, h('div', { class: 'sol-tex', html: tex(s.tex, true) }), h('div', { class: 'sol-mark', html: prose(s.mark || '') }))));
  $$('.sol-tex', box).forEach(el => fitWidth(el.querySelector('.katex-display') || el, el.clientWidth));
}
// shrink a line of maths until it fits its column
function fitWidth(el, max) {
  el.style.fontSize = '';
  const w = el.scrollWidth;
  if (max > 0 && w > max) el.style.fontSize = Math.max(0.6, (max - 4) / w).toFixed(3) + 'em';
}
function fitInk(wt) {
  const row = wt.closest('.wl');
  if (!row) return;
  fitWidth(wt, row.clientWidth - 54 - 8);
}
function toggleSolution(force) {
  if (S.scene !== 1) return;
  const open = force == null ? !S.solutionOpen : !!force;
  S.solutionOpen = open;
  const el = $('#solution');
  el.classList.toggle('open', open);
  $('#solutionTab').setAttribute('aria-pressed', String(open));
  if (open) {
    renderSolution(qview.v || F.base);
    $$('.sol-line', el).forEach((l, i) => anim(l, [{ opacity: 0, transform: 'translateX(-14px)' }, { opacity: 1, transform: 'none' }], { duration: 380, delay: 300 + i * 260, easing: 'ease-out', fill: 'backwards' }));
  }
}

// the turn
let qview = null;
let queued = null;
async function turnTo(move) {
  if (S.scene !== 1 || !F || !dial.angles.hasOwnProperty(move)) return;
  if (S.busy) { queued = move; return; }
  if (move === S.move) return;
  if (isGreyed(move)) { showTip(move, dial.labels[move]); nudgeKnob(); setTimeout(hideTip, 2200); return; }
  $('#dial').classList.remove('hint');
  await asBusy(async g => {
    const prev = S.move;
    hideTip();
    await rotateDial(move);
    if (!alive(g)) return;
    S.move = move;
    markDial(move);
    if (move === 'error') {
      caption('I do', 'Spot the error is its own scene. Over to the ghost student.');
      await sleep(500);
      queueMicrotask(() => goto(2));
      return;
    }
    const v = versionOf(move);
    cardWriting(move);
    const tP = move === 'direct' ? Promise.resolve(null)
      : mcp('transform_question', { move, course: F.course, topics: [F.topic] }, t => `${P.parseRecipe(t).steps.length} steps`).catch(() => null);
    const cP = mcp('check_exam', checkArgs(v), t => P.checkVerdict(t)).catch(() => null);
    const [t, c] = await Promise.all([tP, cP, sleep(460)]);
    if (!alive(g)) return;
    const recipe = move === 'direct' ? DIRECT_RECIPE : (t ? P.parseRecipe(t.text) : null);
    recipeCache[move] = { recipe, check: c ? c.text : null };
    cardShow(move, recipe, c ? c.text : null);
    boardShow(tagsOf(v));
    await qview.morphTo(v);
    if (!alive(g)) return;
    if (S.solutionOpen) toggleSolution(true);
    const fixes = c ? P.parseFix(c.text) : [];
    S.lastFix = fixes;
    const fixLine = fixes.find(f => P.extensionFlag(f));
    treeAdd(move, qview.q);
    if (fixLine) {
      const ext = P.extensionFlag(fixLine);
      S.lastFlag = ext;
      await sleep(260);
      await stampSlam(ext, fixLine);
      const node = tree.nodes.get(move);
      if (node && !node.querySelector('.tn-stamp')) node.querySelector('.tn-page').append(h('div', { class: 'tn-stamp', text: ext.code }));
      await sleep(1250);
      if (!alive(g)) return;
      // the dial refuses: it springs back by itself
      const back = prev && !isGreyed(prev) && prev !== 'error' ? prev : 'direct';
      stampLift();
      await rotateDial(back, { bouncy: true });
      S.move = back;
      markDial(back);
      const cached = recipeCache[back];
      cardShow(back, cached ? cached.recipe : (back === 'direct' ? DIRECT_RECIPE : null), cached ? cached.check : null);
      const bv = versionOf(back);
      boardShow(tagsOf(bv));
      await qview.morphTo(bv, { fast: true });
      treeMark(back);
      if (S.solutionOpen) toggleSolution(true);
    }
  });
}
function stepMove(dir) {
  const order = F.moveOrder;
  let i = order.indexOf(S.move);
  for (let k = 0; k < order.length; k++) {
    i += dir;
    if (i < 0 || i >= order.length) return;
    if (!isGreyed(order[i])) return turnTo(order[i]);
  }
}

async function enterDial(g, first) {
  const content = $('#paperContent');
  qview = new QView(content);
  const v = versionOf(S.move) || F.base;
  if (S.move === 'error' || !versionOf(S.move)) S.move = 'direct';
  qview.render(versionOf(S.move));
  $('.page-foot').textContent = '– 4 –';
  markDial(S.move);
  setKnob(dial.angles[S.move]);
  caption('I do', SNAP ? 'One question, many ways to ask it. Turn the dial: every stop replays the MCP\'s saved reply.'
    : 'One question, many ways to ask it. Turn the dial: every stop is a live call to the MCP.');
  if (first) {
    cardIntro();
    if (!DEMO) $('#dial').classList.add('hint');
  }
  boardShow(tagsOf(versionOf(S.move)));
  if (!tree.nodes.size) treeAdd('direct', qview.q, { fly: false });
  else treeMark(S.move);
  return v;
}

// ---------------------------------------------------------------- charge sheet + marking table (scenes 2, 3)
function buildCharges() {
  const list = $('#csList');
  list.textContent = '';
  $('#csTopic').textContent = F.topic;
  $('.cs-live').textContent = S.chargesSource === 'saved' ? 'saved reply from question_types' : S.chargesSource === 'live' ? 'live from question_types' : S.chargesSource === 'cached' ? 'question_types (cached)' : 'from the family file (MCP offline)';
  S.charges.forEach((c, i) => {
    const b = h('button', { 'data-testid': `charge-${i}`, 'data-index': i },
      h('span', { class: 'cnt', text: `Count ${i + 1}` }), h('span', { class: 'txt', html: prose(c.display) }), h('span', { class: 'box' }));
    b.addEventListener('click', () => onCharge(i));
    list.append(h('li', { class: 'cs-row' }, b));
  });
}
function chargesReset({ show, avail, ghosted } = {}) {
  const rows = $$('.cs-row');
  rows.forEach((r, i) => {
    r.className = 'cs-row';
    r.style.height = ''; r.style.opacity = '';
    r.getAnimations().forEach(a => a.cancel());
    $$('.why', r).forEach(w => w.remove());
    if (avail && !avail.includes(i)) r.classList.add('off');
  });
  $('#charges').classList.toggle('on', !!show);
  $('#charges').classList.toggle('ghosted', !show && !!ghosted);
}
async function chargesCollapse(keep) {
  const rows = $$('.cs-row');
  await Promise.all(rows.map((r, i) => {
    if (i === keep) return null;
    const hgt = r.offsetHeight;
    return anim(r, [{ height: hgt + 'px', opacity: 1 }, { height: '0px', opacity: 0 }], { duration: 420, delay: Math.abs(i - keep) * 18, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
  }));
}
function chargeWhy(i, text) {
  const r = $$('.cs-row')[i];
  if (!r) return;
  $$('.why', r).forEach(w => w.remove());
  const t = r.querySelector('.txt');
  t.append(h('span', { class: 'why', text }));
  r.querySelector('button').classList.remove('shake'); void r.offsetWidth; r.querySelector('button').classList.add('shake');
}
function markingReset() { $('#marking').classList.remove('on'); $('#mkBody').textContent = ''; $('#mkNote').textContent = ''; }
async function markingFill({ q, criteria, awarded, notes }) {
  const m = $('#marking');
  const cs = $('#charges');
  const fin = $('#finals');
  const top = (fin.classList.contains('on') ? fin.offsetTop + fin.offsetHeight : cs.offsetHeight) + 22;
  m.style.top = top + 'px';
  $('#mkQ').textContent = `· Question ${q}`;
  const body = $('#mkBody');
  body.textContent = '';
  $('#mkNote').textContent = '';
  m.classList.add('on');
  await sleep(250);
  const trs = [];
  for (const c of criteria) {
    const tr = h('tr', {}, h('td', { html: prose(c.text) }), h('td', { text: String(c.marks) }));
    body.append(tr);
    trs.push([tr, c]);
    await anim(tr, [{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'ease-out' });
  }
  if (!criteria.some(c => c.marks === 0) && awarded === 0) {
    const tr = h('tr', {}, h('td', { text: 'No marks earned' }), h('td', { text: '0' }));
    body.append(tr); trs.push([tr, { marks: 0 }]);
  }
  await sleep(220);
  const hit = trs.find(([, c]) => c.marks === awarded);
  if (hit) {
    hit[0].classList.add('awarded');
    const cell = hit[0].lastElementChild;
    const sv = svg('svg', { class: 'mk-circle', viewBox: '0 0 64 50' });
    const p = svg('path', { d: ellipsePath(32, 25, 28, 20, 5) });
    sv.append(p); cell.append(sv);
    await drawPath(p, 520);
  }
  const note = $('#mkNote');
  for (const [label, text] of notes) {
    note.append(h('span', { class: 'lost', text: label }));
    const s = h('span', { html: prose(text) });
    note.append(s);
    await anim(s, [{ clipPath: 'inset(-20% 100% -20% 0)' }, { clipPath: 'inset(-20% -2% -20% 0)' }], { duration: clamp(text.length * 16, 400, 1300), easing: 'linear' });
  }
}

// ---------------------------------------------------------------- scene 2: ghost student
function pageHeader(qn, marks, stem) {
  return [
    h('div', { class: 'q-head' }, h('b', { text: `Question ${qn}` }), h('span', { text: `(${marks} mark${marks === 1 ? '' : 's'})` })),
    h('div', { class: 'q-row kind-stem' }, h('div', { class: 'q-text', html: prose(stem) }), h('div', { class: 'q-mark', text: String(marks) })),
  ];
}
function workRow(n, t, testid) {
  return h('div', { class: 'wl', 'data-line': n, 'data-testid': testid },
    h('span', { class: 'wn', text: String(n + 1) }),
    h('span', { class: 'wt ink-blue hidden-ink', html: tex(t) }));
}
async function enterGhost(g) {
  const G = F.ghost;
  S.ghost = { phase: 'writing', tries: 0, chosen: null };
  const content = $('#paperContent');
  content.textContent = '';
  inkClear();
  const qn = (F.questionNumber || 7) + 1;
  content.append(...pageHeader(qn, G.marks, G.stem));
  const work = h('div', { class: 'work' });
  G.lines.forEach((l, i) => work.append(workRow(i, l.tex, `ghost-line-${i}`)));
  content.append(work);
  $$('.wt', work).forEach(fitInk);
  $('.page-foot').textContent = '– 5 –';
  boardShow({ marks: String(G.marks), difficulty: 'medium', demand: 'reasoning', move: 'error', setting: 'pure', answer: '–' });
  chargesReset({ show: false, ghosted: true });
  markingReset();
  $('#finals').classList.remove('on');
  caption('We do', 'A student answered this. One line is wrong. Watch them write it.');
  await sleep(700);
  for (const row of $$('.wl', work)) {
    if (!alive(g)) return;
    await inkWrite(row.querySelector('.wn'), { dur: 160, usePen: false });
    await inkWrite(row.querySelector('.wt'));
    await sleep(140);
  }
  pen('biro').hide();
  if (!alive(g)) return;
  S.ghost.phase = 'circle';
  $$('.wl', work).forEach(r => r.classList.add('clickable'));
  caption('We do', 'Find the line with the mistake. Circle it with the pen.');
}
function ghostPick(n, strokePath) {
  if (S.scene !== 2 || S.ghost.phase !== 'circle') return;
  return asBusy(g => ghostPickRun(n, strokePath, g));
}
async function ghostPickRun(n, strokePath, g) {
  const G = F.ghost;
  S.ghost.phase = 'judging';
  const row = $(`[data-testid="ghost-line-${n}"]`);
  const wt = row.querySelector('.wt');
  const r = rectIn(wt, sheet);
  let path = strokePath;
  if (!path) path = await circleBox(r, { seed: n + 2 });
  if (n !== G.badLine) {
    S.ghost.tries++;
    const note = await noteAt(Math.min(r.x + r.w + 40, 852 - 340), r.y - 6, prose(G.wrongCircleNote || 'That line follows from the one before.'));
    await sleep(1500);
    await Promise.all([anim(path, [{ opacity: 0.9 }, { opacity: 0 }], { duration: 420, fill: 'forwards' }), anim(note, [{ opacity: 1 }, { opacity: 0 }], { duration: 420, fill: 'forwards' })]);
    path.remove(); note.remove();
    if (alive(g)) { S.ghost.phase = 'circle'; caption('We do', 'Not that one. Try again: which line does not follow from the one above?'); }
    return;
  }
  S.ghost.chosen = n;
  path.style.strokeWidth = '5.5';
  $$('.wl').forEach(x => x.classList.remove('clickable'));
  caption('We do', 'Right line. Now name the charge: which common error is it?');
  S.ghost.phase = 'charge';
  chargesReset({ show: true });
  $$('.cs-row').forEach((row, i) => anim(row, [{ opacity: 0, transform: 'translateX(18px)' }, { opacity: 1, transform: 'none' }], { duration: 300, delay: 120 + i * 40, fill: 'backwards' }));
}
function ghostCharge(i) {
  if (S.scene !== 2 || S.ghost.phase !== 'charge') return;
  return asBusy(g => ghostChargeRun(i, g));
}
async function ghostChargeRun(i, g) {
  const G = F.ghost;
  const right = P.findCharge(S.charges, G.errorName);
  if (i !== right) {
    $$('.cs-row')[i].classList.add('struck');
    chargeWhy(i, 'not this one');
    return;
  }
  S.ghost.phase = 'marking';
  const row = $$('.cs-row')[i];
  row.classList.add('chosen');
  await sleep(380);
  await chargesCollapse(i);
  if (!alive(g)) return;
  caption('We do', 'How many marks did the student get? The marking guidelines decide.');
  await markingFill({
    q: (F.questionNumber || 7) + 1, criteria: G.criteria, awarded: G.awarded,
    notes: [['Mark lost', G.markerNote]],
  });
  if (!alive(g)) return;
  await scoreAt(G.awarded, G.marks);
  // corrections in red, from the bad line on
  caption('We do', 'Now the fix, in red: every line from the mistake on.');
  const work = $('.work');
  $$('path.stroke', inkSvg).forEach(p => anim(p, [{ opacity: 0.9 }, { opacity: 0 }], { duration: 380, fill: 'forwards' }));
  for (const fx of (G.fix || []).slice().sort((a, b) => a.line - b.line)) {
    if (!alive(g)) return;
    const orig = $(`[data-testid="ghost-line-${fx.line}"]`);
    if (!orig) continue;
    const wt = orig.querySelector('.wt');
    const st = h('i', { class: 'strike' });
    wt.append(st);
    await anim(st, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 300, easing: 'ease-out', fill: 'backwards' });
    orig.classList.add('struck');
    const fs0 = parseFloat(wt.style.fontSize) || 1;
    wt.style.fontSize = (fs0 * 0.72).toFixed(3) + 'em'; wt.style.opacity = '.62';
    await anim(wt, [{ fontSize: fs0 + 'em', opacity: 1 }, { fontSize: (fs0 * 0.72).toFixed(3) + 'em', opacity: 0.62 }], { duration: 320, easing: 'cubic-bezier(.4,0,.2,1)' });
    const fixRow = h('div', { class: 'wl fix' }, h('span', { class: 'wn', text: '↳' }), h('span', { class: 'wt ink-red hidden-ink', html: tex(fx.tex) }));
    work.insertBefore(fixRow, orig.nextSibling);
    fitInk(fixRow.querySelector('.wt'));
    const hgt = fixRow.offsetHeight;
    await anim(fixRow, [{ height: '0px', opacity: 0 }, { height: hgt + 'px', opacity: 1 }], { duration: 320, easing: 'cubic-bezier(.3,.8,.3,1)' });
    await inkWrite(fixRow.querySelector('.wn'), { dur: 140, usePen: false });
    await inkWrite(fixRow.querySelector('.wt'), { penKind: 'marker' });
  }
  pen('marker').hide();
  S.ghost.phase = 'done';
  caption('We do', 'One slip, one mark gone. You found it and named it. Next: you plant one.');
}

// freehand circling on the page (scene 2)
let stroke = null;
function sheetPoint(e) { const b = sheet.getBoundingClientRect(); return [(e.clientX - b.left) / SCALE, (e.clientY - b.top) / SCALE]; }
sheet.addEventListener('pointerdown', e => {
  if (!(S.scene === 2 && S.ghost.phase === 'circle')) return;
  e.preventDefault();
  const p = svg('path', { class: 'stroke', d: '' });
  inkSvg.append(p);
  stroke = { pts: [sheetPoint(e)], path: p, row: e.target.closest && e.target.closest('.wl') };
  try { sheet.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
});
sheet.addEventListener('pointermove', e => {
  if (!stroke) return;
  stroke.pts.push(sheetPoint(e));
  stroke.path.setAttribute('d', smooth(stroke.pts));
});
const endStroke = () => {
  if (!stroke) return;
  const s = stroke;
  stroke = null;
  const xs = s.pts.map(p => p[0]), ys = s.pts.map(p => p[1]);
  const bb = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  const rows = $$('.work > .wl:not(.fix)');
  const g = GEN;
  if (bb.w < 16 && bb.h < 16) {
    s.path.remove();
    let row = s.row && !s.row.classList.contains('fix') ? s.row : null;
    if (!row) row = rows.find(r => { const rr = rectIn(r, sheet); return bb.y >= rr.y && bb.y <= rr.y + rr.h; });
    if (row) ghostPick(+row.dataset.line, null);
    return;
  }
  // the line whose box holds most of the stroke wins
  let best = null, bestScore = -1;
  const cy = bb.y + bb.h / 2;
  for (const r of rows) {
    const rr = rectIn(r.querySelector('.wt'), sheet);
    const ov = Math.max(0, Math.min(bb.y + bb.h, rr.y + rr.h) - Math.max(bb.y, rr.y)) / rr.h;
    const inside = s.pts.filter(([x, y]) => y >= rr.y - 14 && y <= rr.y + rr.h + 14).length / s.pts.length;
    const score = ov + inside * 0.5 - Math.abs(rr.y + rr.h / 2 - cy) / 400;
    if (score > bestScore) { bestScore = score; best = r; }
  }
  if (best && bestScore > 0.15) ghostPick(+best.dataset.line, s.path);
  else anim(s.path, [{ opacity: 0.9 }, { opacity: 0 }], { duration: 400, fill: 'forwards' }).then(() => s.path.remove());
};
sheet.addEventListener('pointerup', endStroke);
sheet.addEventListener('pointercancel', endStroke);

// ---------------------------------------------------------------- scene 3: plant the bug
async function enterPlant(g) {
  const Pl = F.plant;
  S.plant = { phase: 'writing', charge: null, option: null };
  const content = $('#paperContent');
  content.textContent = '';
  inkClear();
  const qn = (F.questionNumber || 7) + 2;
  const tape = h('div', { class: 'tape', text: 'Hide one mistake. Then see if the marker finds it.' });
  content.append(...pageHeader(qn, Pl.marks, Pl.stem));
  const work = h('div', { class: 'work' });
  Pl.lines.forEach((l, i) => {
    const row = workRow(i, l.tex, `plant-line-${i}`);
    row.addEventListener('click', () => onPlantLine(i));
    work.append(row);
  });
  content.append(work);
  $$('.wt', work).forEach(fitInk);
  sheet.append(tape);
  tape.style.visibility = 'hidden';
  $('.page-foot').textContent = '– 6 –';
  boardShow({ marks: String(Pl.marks), difficulty: 'medium', demand: 'reasoning', move: 'error', setting: 'pure', answer: 'exact' });
  markingReset();
  $('#finals').classList.remove('on');
  const avail = S.charges.map((c, i) => i).filter(i => Pl.options.some(o => P.findCharge(S.charges, o.errorName) === i));
  S.plant.avail = avail;
  chargesReset({ show: false, avail, ghosted: true });
  caption('You do', 'Roles swap. Here is a correct solution. You are going to break it.');
  await sleep(500);
  for (const row of $$('.wl', work)) {
    if (!alive(g)) return;
    await inkWrite(row.querySelector('.wn'), { dur: 120, usePen: false });
    await inkWrite(row.querySelector('.wt'), { dur: clamp(rectIn(row.querySelector('.wt'), sheet).w * 1.1, 260, 700) });
  }
  pen('biro').hide();
  if (!alive(g)) return;
  tape.style.visibility = 'visible';
  await anim(tape, [{ transform: 'translateY(-40px) rotate(-4deg) scale(1.08)', opacity: 0 }, { transform: 'rotate(-1.2deg)', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.3,1.3,.5,1)' });
  chargesReset({ show: true, avail });
  $$('.cs-row').forEach((row, i) => anim(row, [{ opacity: 0, transform: 'translateX(18px)' }, { opacity: row.classList.contains('off') ? 0.36 : 1, transform: 'none' }], { duration: 300, delay: i * 40, fill: 'backwards' }));
  S.plant.phase = 'charge';
  caption('You do', 'Pick a charge from the sheet. The lines where that mistake could hide will light up.');
}
function plantCharge(i) {
  const Pl = F.plant;
  if (!['charge', 'line'].includes(S.plant.phase)) return;
  if (!S.plant.avail.includes(i)) { chargeWhy(i, 'nowhere to hide it here'); return; }
  S.plant.charge = i;
  $$('.cs-row').forEach((r, k) => r.classList.toggle('chosen', k === i));
  const lines = Pl.options.filter(o => P.findCharge(S.charges, o.errorName) === i).map(o => o.line);
  $$('.work > .wl').forEach(r => { const n = +r.dataset.line; r.classList.toggle('glow', lines.includes(n)); r.classList.toggle('clickable', lines.includes(n)); });
  S.plant.phase = 'line';
  caption('You do', lines.length === 1 ? 'One line can carry that mistake. Click it to plant the bug.' : 'Click the line where you will plant the bug.');
}
async function onPlantLine(n) {
  if (S.scene !== 3) return;
  const Pl = F.plant;
  const row = $(`[data-testid="plant-line-${n}"]`);
  if (S.plant.phase !== 'line') {
    if (S.plant.phase === 'charge' && row) { row.classList.remove('shake'); void row.offsetWidth; row.classList.add('shake'); caption('You do', 'First pick a charge from the sheet.'); }
    return;
  }
  const opt = Pl.options.find(o => o.line === n && P.findCharge(S.charges, o.errorName) === S.plant.charge);
  if (!opt) { row.classList.remove('shake'); void row.offsetWidth; row.classList.add('shake'); return; }
  await asBusy(async g => {
    S.plant.phase = 'planting';
    S.plant.option = opt;
    $$('.work > .wl').forEach(r => r.classList.remove('glow', 'clickable'));
    const wt = row.querySelector('.wt');
    await inkErase(wt);
    wt.innerHTML = tex(opt.brokenTex);
    fitInk(wt);
    await inkWrite(wt);
    pen('biro').hide();
    if (!alive(g)) return;
    await chargesCollapse(S.plant.charge);
    // the four final answers
    const fin = $('#finals');
    fin.style.top = ($('#charges').offsetHeight + 24) + 'px';
    const box = $('#finOpts');
    box.textContent = '';
    $('#finNote').textContent = '';
    opt.finals.forEach((f, k) => {
      const b = h('button', { class: 'fin', 'data-testid': `plant-final-${k}` }, h('b', { text: 'ABCD'[k] }), h('span', { html: tex(f) }));
      b.addEventListener('click', () => onFinal(k));
      box.append(b);
    });
    fin.classList.add('on');
    S.plant.phase = 'final';
    caption('You do', 'Your bug changes everything after it. Carry it through: what does the final answer become?');
  });
}
async function onFinal(k) {
  if (S.scene !== 3 || S.plant.phase !== 'final') return;
  const opt = S.plant.option;
  const b = $(`[data-testid="plant-final-${k}"]`);
  if (k !== opt.finalsCorrect) {
    b.classList.add('wrong');
    b.classList.remove('shake'); void b.offsetWidth; b.classList.add('shake');
    $('#finNote').textContent = `Not quite. Start from your new line ${opt.line + 1} and follow it down.`;
    return;
  }
  await asBusy(async g => {
    S.plant.phase = 'following';
    b.classList.add('right');
    $('#finNote').textContent = '';
    caption('You do', 'Right. The later lines rewrite themselves to follow your bug.');
    for (const fo of (opt.followOn || []).slice().sort((a, c) => a.line - c.line)) {
      if (!alive(g)) return;
      const wt = $(`[data-testid="plant-line-${fo.line}"] .wt`);
      if (!wt) continue;
      await inkErase(wt, 200);
      wt.innerHTML = tex(fo.tex);
      fitInk(wt);
      await inkWrite(wt, { dur: clamp(rectIn(wt, sheet).w * 1.3, 300, 800) });
    }
    pen('biro').hide();
    if (!alive(g)) return;
    S.plant.phase = 'marker';
    caption('You do', 'Now the marker reads your script. Will they find the bug?');
    await sleep(500);
    await markerRead(opt, g);
    if (!alive(g)) return;
    await markingFill({
      q: (F.questionNumber || 7) + 2, criteria: F.plant.criteria, awarded: opt.awarded,
      notes: [['Mark lost', opt.markerNote], ['The error', S.charges[S.plant.charge] ? S.charges[S.plant.charge].display : opt.errorName]],
    });
    if (!alive(g)) return;
    await scoreAt(opt.awarded, F.plant.marks);
    S.plant.phase = 'done';
    caption('You do', 'Found, quoted and named. Planting a bug means knowing exactly where the marks live.');
  });
}
async function markerRead(opt, g) {
  const p = pen('marker');
  const rows = $$('.work > .wl');
  const first = rectIn(rows[0].querySelector('.wt'), sheet);
  p.at(first.x - 30, first.y - 20);
  p.show();
  let at = [first.x - 30, first.y - 20];
  const move = async (x, y, d) => { const [x0, y0] = at; await tween(d, t => p.at(lerp(x0, x, t), lerp(y0, y, t) + Math.sin(t * Math.PI) * -6), easeInOut); at = [x, y]; };
  for (let i = 0; i < rows.length; i++) {
    if (!alive(g)) return;
    const r = rectIn(rows[i].querySelector('.wt'), sheet);
    if (i < opt.line) {
      await move(r.x + r.w * 0.45, r.y + r.h * 0.6, 380);
      await move(r.x + r.w + 26, r.y + r.h * 0.55, 260);
      await tickAt(r.x + r.w + 30, r.y + r.h * 0.5);
      await sleep(150);
    } else {
      await move(r.x + r.w * 0.5, r.y + r.h * 0.7, 420);
      await sleep(380);
      await move(r.x - 20, r.y + r.h * 0.5, 240);
      const cp = svg('path', { class: 'stroke', d: ellipsePath(r.x + r.w / 2, r.y + r.h / 2, r.w / 2 + 24, r.h / 2 + 14, 11) });
      inkSvg.append(cp);
      const len = cp.getTotalLength();
      cp.style.strokeDasharray = `${len}`;
      await tween(700, t => {
        cp.style.strokeDashoffset = `${len * (1 - t)}`;
        const pt = cp.getPointAtLength(len * t);
        p.at(pt.x, pt.y);
      }, easeInOut);
      cp.style.strokeDasharray = '';
      // the quote goes in its own row under the planted line
      const qrow = h('div', { class: 'wl fix' }, h('span', { class: 'wn', text: '' }), h('span', { class: 'wt ink-red', style: 'font: 25px/1.25 var(--marker); visibility:hidden', html: prose(opt.markerQuote) }));
      rows[i].parentNode.insertBefore(qrow, rows[i].nextSibling);
      const hgt = qrow.offsetHeight;
      await anim(qrow, [{ height: '0px' }, { height: hgt + 'px' }], { duration: 320, easing: 'cubic-bezier(.3,.8,.3,1)' });
      await inkWrite(qrow.querySelector('.wt'), { penKind: 'marker', dur: clamp(opt.markerQuote.length * 22, 700, 1700) });
      break;
    }
  }
  p.hide();
}

// ---------------------------------------------------------------- scene 4: print
let planReq = 0;
const MOVE_ABBR = { direct: 'direct', reverse: 'reverse', parameter: 'param', 'show-that': 'show', context: 'context', graph: 'graph', explain: 'explain', error: 'error', 'multiple-choice': 'MC', harder: 'harder', easier: 'easier', hence: 'hence', decide: 'decide', prove: 'prove', combine: 'combine', 'hsc-style': 'HSC' };
function seedDrum(seed) {
  const drum = $('#seedDrum');
  drum.textContent = '';
  for (let k = -2; k <= 2; k++) drum.append(h('div', { class: k ? 'side' : '', text: seed + k >= SEEDS[0] && (!SNAP || seed + k <= SEEDS[1]) ? String(seed + k) : '' }));
  drum.style.transform = `translateY(${-112 * 2 + 28}px)`;
  if (SNAP) {
    $('[data-testid="seed-up"]').disabled = seed >= SEEDS[1];
    $('[data-testid="seed-down"]').disabled = seed <= SEEDS[0];
  }
}
async function seedRoll(dir) {
  const drum = $('#seedDrum');
  const y0 = -112 * 2 + 28;
  await anim(drum, [{ transform: `translateY(${y0}px)` }, { transform: `translateY(${y0 - dir * 112}px)` }], { duration: 420, easing: 'cubic-bezier(.3,1.35,.5,1)' });
}
async function setSeed(seed) {
  if (seed < SEEDS[0] || seed > SEEDS[1]) return;
  const dir = Math.sign(seed - S.seed) || 1;
  S.seed = seed;
  await seedRoll(dir);
  seedDrum(seed);
  await runPlan(seed);
}
async function runPlan(seed) {
  const id = ++planReq;
  busyN++; setBusy();
  try {
    const args = { course: F.course, kind: 'topic_test', total_marks: 20, seed, topics: [{ topic: F.topic }], require: [{ move: 'error', count: 2 }] };
    let res = null;
    try { res = await mcp('plan_exam', args, t => { const pl = P.parsePlan(t); return `${pl.items.length} items, ${pl.items.reduce((s, i) => s + i.marks, 0)} marks`; }); } catch { /* offline */ }
    if (id !== planReq || S.scene !== 4) return;
    if (!res) { $('#achievedText').textContent = 'plan_exam did not answer.'; return; }
    const plan = P.parsePlan(res.text);
    S.plan = plan;
    drawBars(plan);
    $('#achievedText').textContent = plan.achieved || '';
    const sh = plan.shares;
    const errs = plan.items.filter(i => i.move === 'error').length;
    boardShow({
      marks: String(plan.items.reduce((s, i) => s + i.marks, 0)),
      difficulty: sh.easy != null ? `${sh.easy}/${sh.medium}/${sh.hard}` : '',
      demand: sh.routine != null ? `${sh.routine}% RTN` : '',
      move: `SEED ${seed}`,
      setting: sh.context != null ? `${sh.context}% CTX` : '',
      answer: sh.exact != null ? `${sh.exact}% EXACT` : '',
    });
    $('#bpSub').textContent = `Section II · ${plan.items.length} items · ${errs} error item${errs === 1 ? '' : 's'}`;
  } finally { busyN = Math.max(0, busyN - 1); setBusy(); }
}
function drawBars(plan) {
  const box = $('#bpBars');
  const items = plan.items;
  const max = Math.max(5, ...items.map(i => i.marks));
  const unit = 236 / max;
  const old = $$('.bar', box);
  items.forEach((it, i) => {
    let bar = old[i];
    if (!bar) {
      bar = h('div', { class: 'bar' }, h('div', { class: 'col' }, h('span', { class: 'mk' })), h('div', { class: 'lab' }), h('div', { class: 'mv' }));
      bar.querySelector('.col').style.height = '0px';
      box.append(bar);
      void bar.offsetHeight;
    }
    bar.className = `bar ${it.difficulty}${it.move === 'error' ? ' err' : ''}`;
    const col = bar.querySelector('.col');
    col.style.transitionDelay = `${i * 45}ms`;
    col.style.height = `${it.marks * unit}px`;
    bar.querySelector('.mk').textContent = it.marks;
    bar.querySelector('.lab').textContent = it.label;
    bar.querySelector('.mv').textContent = MOVE_ABBR[it.move] || it.move;
    bar.title = `${it.label}: ${it.marks} marks, ${it.difficulty}, ${it.demand}, ${it.move}, ${it.setting}, ${it.answer}`;
  });
  old.slice(items.length).forEach(b => { b.querySelector('.col').style.height = '0px'; setTimeout(() => b.remove(), 600); });
}
let printData = null;
async function doPrint() {
  if (S.scene !== 4 || S.print.phase === 'printing') return;
  const arm = $('.lever-arm');
  await asBusy(async g => {
    S.print.phase = 'printing';
    const printer = $('#printer');
    printer.classList.remove('done');
    anim(arm, [{ transform: 'rotate(-24deg)' }, { transform: 'rotate(62deg)', offset: 0.45 }, { transform: 'rotate(50deg)', offset: 0.6 }, { transform: 'rotate(-30deg)', offset: 0.88 }, { transform: 'rotate(-24deg)' }], { duration: 1100, easing: 'cubic-bezier(.3,.1,.3,1)' });
    await sleep(380);
    printer.classList.add('busy');
    $('#printerStatus').textContent = SNAP ? 'feeding the printed pages…' : 'typesetting with tectonic…';
    $('#printNote').textContent = '';
    const tray = $('#tray');
    tray.textContent = '';
    const t0 = performance.now();
    let data = null, err = null;
    try {
      // snapshot mode: the pages were typeset when the copy was built; its manifest lists them
      const url = SNAP ? new URL(`print/${encodeURIComponent(F._dir)}/manifest.json`, APP_BASE) : new URL(`/api/print/${encodeURIComponent(F._dir)}`, location.href);
      const r = await fetch(url);
      const j = await r.json().catch(() => null);
      if (!r.ok || !j || !j.paper) throw new Error((j && j.error) || `HTTP ${r.status}`);
      if (SNAP) for (const side of [j.paper, j.guide]) side.pages = side.pages.map(u => new URL(u, url).href);
      data = j;
    } catch (e) { err = e; }
    if (!alive(g)) return;
    const took = performance.now() - t0;
    const secs = took < 1000 ? `${Math.round(took)} ms` : `${(took / 1000).toFixed(1)} s`;
    printer.classList.remove('busy');
    if (!data) {
      S.print.phase = 'error';
      $('#printerStatus').textContent = 'printer offline';
      $('#printNote').textContent = SNAP ? `This copy has no printed pages for ${F._dir}.` : `GET /api/print/${F._dir} failed: ${String(err && err.message || err).slice(0, 120)}`;
      tray.append(h('div', { class: 'tray-empty', text: SNAP ? 'No paper came out: the printed pages are missing from this copy.' : 'No paper came out: the print server did not answer.' }));
      return;
    }
    printData = data;
    $('#printerStatus').textContent = SNAP ? `nswexam.cls · ${data.paper.pages.length} pages` : `nswexam.cls · ${data.paper.pages.length} pages · ${secs}`;
    const built = data.built
      ? ` Built from this family's versions: ${plural(data.built.included.length, 'question', 'questions')}, ${data.built.totalMarks} marks${data.built.skipped.length ? `; left out: ${data.built.skipped.map(x => x.move).join(', ')}` : ''}.`
      : '';
    $('#printNote').textContent = SNAP ? `${data.paper.pages.length} pages of real nswexam.cls output, typeset when this copy was built.${built}`
      : `${data.paper.pages.length} pages, real nswexam.cls output${data.cached ? ' (cached build)' : ''}.${built}`;
    S.print.guide = false;
    await feedPages(data.paper.pages, g);
    if (!alive(g)) return;
    printer.classList.add('done');
    const gt = $('#guideToggle');
    gt.disabled = false;
    gt.setAttribute('aria-pressed', 'false');
    if (!SNAP) {
      const link = $('#pdfLink');
      link.href = new URL(data.paper.pdf, location.href).href;
      link.hidden = false;
    }
    S.print.phase = 'printed';
  });
}
async function feedPages(pages, g) {
  const tray = $('#tray');
  const imgs = await Promise.all(pages.map(u => new Promise(res => {
    const img = new Image();
    img.onload = () => res(img); img.onerror = () => res(null);
    img.src = new URL(u, location.href).href;
  })));
  // printed in reverse so page 1 lands face up on top of the stack
  const order = imgs.map((img, i) => ({ img, i })).filter(o => o.img).reverse();
  const n = order.length;
  const spread = n > 1 ? Math.min(70, 236 / (n - 1)) : 0;
  const per = clamp(2600 / Math.max(1, n), 260, 520);
  const flights = [];
  order.forEach(({ img }, k) => {
    const pg = h('div', { class: 'pg' }, img);
    pg.style.left = (40 + k * spread) + 'px';
    pg.style.zIndex = String(k + 1);
    tray.append(pg);
    const rot = (k - (n - 1) / 2) * 0.9;
    const y = 14 + k * 8;
    pg.style.transform = `translateY(${y}px) rotate(${rot}deg)`;
    flights.push(anim(pg, [
      { transform: 'translateY(-102%) rotate(0deg)' },
      { transform: `translateY(${y + 16}px) rotate(${rot * 0.5}deg)`, offset: 0.8 },
      { transform: `translateY(${y}px) rotate(${rot}deg)` },
    ], { duration: k === n - 1 ? 900 : 640, delay: k * per, easing: 'cubic-bezier(.35,.05,.3,1)', fill: 'backwards' }));
  });
  await Promise.all(flights);
  if (!alive(g)) return;
}
async function toggleGuide() {
  if (S.scene !== 4 || !printData || S.print.phase !== 'printed') return;
  await asBusy(async g => {
    S.print.phase = 'swapping';
    const guide = !S.print.guide;
    S.print.guide = guide;
    $('#guideToggle').setAttribute('aria-pressed', String(guide));
    const tray = $('#tray');
    const pgs = $$('.pg', tray);
    await Promise.all(pgs.reverse().map((pg, i) => anim(pg, [{ transform: getComputedStyle(pg).transform }, { transform: 'translateY(-104%)' }], { duration: 420, delay: i * 70, easing: 'cubic-bezier(.5,0,.8,.4)', fill: 'forwards' })));
    tray.textContent = '';
    const set = guide ? printData.guide : printData.paper;
    $('#printerStatus').textContent = `${guide ? 'marking guide' : 'paper'} · ${set.pages.length} pages`;
    await feedPages(set.pages, g);
    if (!SNAP) {
      $('#pdfLink').href = new URL(set.pdf, location.href).href;
      $('#pdfLink').textContent = guide ? 'Download the marking guide PDF ↓' : 'Download the PDF ↓';
    }
    if (alive(g)) S.print.phase = 'printed';
  });
}
async function enterPrint(g) {
  if (S.print.phase !== 'printed') { $('#tray').innerHTML = '<div class="tray-empty">The paper comes out here. Pull the lever.</div>'; }
  caption('Take it away', SNAP ? 'Every seed is a new paper plan, a saved reply from plan_exam. Pull the lever to print a real nswexam.cls paper.'
    : 'Every seed is a new paper plan, live from plan_exam. Pull the lever to print a real nswexam.cls paper.');
  seedDrum(S.seed);
  $('#achievedText').textContent = '…';
  await runPlan(S.seed);
}

// ---------------------------------------------------------------- scene switching
async function pageSwap(build, { first = false, hideAfter = false } = {}) {
  const sh = $('#sheetHolder');
  sh.getAnimations().forEach(a => a.cancel());
  if (!first && sh.style.display !== 'none') {
    await anim(sh, [{ transform: 'none', opacity: 1 }, { transform: 'translate(-60px, -18px) rotate(-1.6deg)', opacity: 0 }], { duration: 300, easing: 'cubic-bezier(.5,0,.75,0)', fill: 'forwards' });
  }
  build();
  if (hideAfter) { sh.style.display = 'none'; sh.getAnimations().forEach(a => a.cancel()); return; }
  sh.style.display = '';
  await anim(sh, [{ transform: 'translate(70px, 36px) rotate(1.8deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: first ? 600 : 480, easing: 'cubic-bezier(.2,.9,.25,1)' });
  sh.getAnimations().forEach(a => a.cancel());
}
async function goto(n, { first = false } = {}) {
  n = +n;
  if (![1, 2, 3, 4].includes(n) || !F) return;
  if (n === S.scene && !first) return;
  GEN++;
  busyN = 0; setBusy();
  queued = null;
  const g = GEN;
  S.scene = n;
  document.body.className = `scene-${n}${DEMO ? ' demo' : ''}`;
  $$('.scene-tab').forEach(t => t.classList.toggle('active', +t.dataset.scene === n));
  $$('.panel').forEach(p => p.classList.toggle('on', p.dataset.scene.split(' ').includes(String(n))));
  if (S.solutionOpen) { S.solutionOpen = false; $('#solution').classList.remove('open'); $('#solutionTab').setAttribute('aria-pressed', 'false'); }
  hideTip();
  stampEl.style.opacity = '0';
  Object.values(pens).forEach(p => p.hide());
  await asBusy(async () => {
    if (n === 4) {
      await pageSwap(() => { inkClear(); $$('.tape', sheet).forEach(t => t.remove()); $('#paperContent').textContent = ''; }, { first, hideAfter: true });
      if (alive(g)) await enterPrint(g);
      return;
    }
    let after = null;
    await pageSwap(() => {
      inkClear();
      $$('.tape', sheet).forEach(t => t.remove());
      if (n === 1) enterDial(g, first);
      if (n === 2) after = enterGhost;
      if (n === 3) after = enterPlant;
      if (after) { $('#paperContent').textContent = ''; }
    }, { first });
    if (after && alive(g)) await after(g);
  });
}
function onCharge(i) {
  if (S.scene === 2) return ghostCharge(i);
  if (S.scene === 3) return plantCharge(i);
}


// ---------------------------------------------------------------- the menu: course, topic, question set
// Shown when the address has no ?family=, and over any scene from the wordmark or "Change
// topic". Topics come live from question_types {course}; which topics have question sets on
// disk comes from /api/families; writing a topic goes through /api/generate.
const COURSES = [
  { id: 'standard-1', name: 'Mathematics Standard 1', short: 'Standard 1' },
  { id: 'standard-2', name: 'Mathematics Standard 2', short: 'Standard 2' },
  { id: 'advanced', name: 'Mathematics Advanced', short: 'Advanced' },
  { id: 'extension-1', name: 'Mathematics Extension 1', short: 'Extension 1' },
  { id: 'extension-2', name: 'Mathematics Extension 2', short: 'Extension 2' },
];
const ACTIVE_JOB = new Set(['queued', 'writing', 'checking', 'repairing']);
const EST_SECS = 240;
const M = {
  open: false, course: null, topic: null, topics: {}, topicSource: {}, families: [], jobs: [], history: null,
  maxRunning: 2, timer: null, tick: null, sideKey: '', readyP: null, rowKeys: {},
};
S.menu = M;
const root = document.documentElement;
const sameTopic = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const clock = secs => `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function urlFor(id) {
  const q = new URLSearchParams(location.search);
  q.delete('family');
  const parts = id ? [`family=${encodeURIComponent(id)}`] : [];
  if (q.toString()) parts.push(q.toString());
  return location.pathname + (parts.length ? `?${parts.join('&')}` : '');
}

async function loadFamilies() {
  try {
    const r = await fetch(SNAP ? new URL('data/families.json', APP_BASE) : new URL('/api/families', location.href), { cache: 'no-store' });
    if (!r.ok) return;
    let list = await r.json();
    if (list.length && list.every(f => f.course === undefined)) {
      // a server started before the menu existed lists only {id, courseName, topic}: read the rest from each family.json
      list = (await Promise.all(list.map(async f => {
        try {
          const j = await (await fetch(new URL(`${f.id}/family.json`, CONTENT_BASE), { cache: 'no-store' })).json();
          const moves = (j.moveOrder || []).filter(mv => (mv === 'direct' ? j.base : (j.versions || {})[mv]));
          return { id: f.id, dir: f.id, course: j.course, courseName: j.courseName, topic: j.topic, outcome: j.outcome, stem: (j.base || {}).stem || '', marks: (j.base || {}).marks, moves, printable: null, paper: null, state: 'ready' };
        } catch { return null; }
      }))).filter(Boolean);
    }
    M.families = list;
  } catch { /* keep the last list */ }
}
async function loadStatus() {
  if (SNAP) return; // nothing is written in the static copy
  try {
    const r = await fetch(new URL('/api/generate/status', location.href), { cache: 'no-store' });
    M.noJobs = r.status === 404;
    if (!r.ok) return;
    const j = await r.json();
    const at = performance.now();
    M.jobs = (j.jobs || []).map(x => ({ ...x, at }));
    M.history = j.history || null;
    M.maxRunning = j.maxRunning || 2;
  } catch { /* server without the generate endpoints: nothing to show */ }
}
const jobSig = () => M.jobs.map(j => `${j.id}:${j.state}`).join('|');

function topicInfo(course, t) {
  const fams = M.families.filter(f => f.course === course && sameTopic(f.topic, t.name));
  const ready = fams.filter(f => (f.state || 'ready') === 'ready').sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const jobs = M.jobs.filter(j => j.course === course && sameTopic(j.topic, t.name));
  const active = jobs.filter(j => ACTIVE_JOB.has(j.state)).pop() || null;
  const last = jobs[jobs.length - 1] || null;
  const failed = !active && last && last.state === 'failed' ? last : null;
  const state = active ? active.state : ready.length ? 'ready' : failed ? 'failed' : 'none';
  return { ready, active, failed, state };
}

function displayTopics(course) {
  const list = M.topics[course] || [];
  const byCode = (a, b) => (a.outcomes[0] || '').localeCompare(b.outcomes[0] || '', 'en', { numeric: true });
  const groups = [[11, 'Year 11'], [12, 'Year 12'], [null, 'Other topics']]
    .map(([year, label]) => ({ year, label, topics: list.filter(t => t.year === year).sort(byCode) }))
    .filter(g => g.topics.length);
  let n = 0;
  for (const g of groups) for (const t of g.topics) t.n = n++;
  return groups;
}
const selectedTopic = () => (M.topics[M.course] || []).find(t => sameTopic(t.name, M.topic)) || null;

// ---- the left column: five course booklets
function renderCourses() {
  const box = $('#mcList');
  box.textContent = '';
  for (const c of COURSES) {
    box.append(h('button', { class: 'mc-book', 'data-testid': `menu-course-${c.id}`, 'data-course': c.id, onclick: () => selectCourse(c.id) },
      h('span', { class: 'mc-kicker', text: 'Mathematics' }),
      h('span', { class: 'mc-name', text: c.short }),
      h('span', { class: 'mc-count' }),
      h('i', { class: 'mc-busy', title: 'a topic is being written' })));
  }
  updateCourses();
}
function updateCourses() {
  for (const b of $$('.mc-book')) {
    const c = b.dataset.course;
    b.classList.toggle('on', c === M.course);
    b.setAttribute('aria-pressed', String(c === M.course));
    const topics = M.topics[c];
    const ready = new Set(M.families.filter(f => f.course === c && (f.state || 'ready') === 'ready').map(f => String(f.topic).toLowerCase())).size;
    const busy = M.jobs.some(j => j.course === c && ACTIVE_JOB.has(j.state));
    b.querySelector('.mc-count').textContent = `${topics ? `${topics.length} topics · ` : ''}${ready} ready`;
    b.classList.toggle('busy', busy);
  }
}

async function selectCourse(c, { topic } = {}) {
  if (!COURSES.some(x => x.id === c)) return;
  const changed = c !== M.course;
  M.course = c;
  if (topic !== undefined) M.topic = topic;
  else if (changed) M.topic = null;
  updateCourses();
  if (!M.topics[c]) {
    renderSheetLoading(c);
    try {
      const r = await mcp('question_types', { course: c }, t => `${P.parseTopicList(t).length} topics`);
      const list = P.parseTopicList(r.text);
      M.topicSource[c] = list.length ? (r.saved ? 'saved' : r.cached ? 'cached' : 'live') : 'empty';
      if (list.length) M.topics[c] = list;
    } catch { M.topicSource[c] = 'offline'; }
    if (M.course !== c) return;
  }
  renderSheet({ turn: changed });
  renderSide({ force: true });
  updateCourses();
  updateMenuStatus();
}

// ---- the centre: the course's contents page
function sheetHead(course, extra) {
  const src = M.topicSource[course.id];
  const live = src === 'saved' ? 'question_types · saved reply' : src === 'live' ? 'live from question_types' : src === 'cached' ? 'question_types (cached)' : 'question_types';
  return h('div', { class: 'ms-head' },
    h('div', { class: 'ms-top' }, h('span', { class: 'ms-kicker', text: 'Topic tests' }), h('span', { class: 'ms-live', text: live })),
    h('h2', { class: 'ms-title', text: course.name }),
    extra);
}
function renderSheetLoading(c) {
  const course = COURSES.find(x => x.id === c);
  const inner = $('#msInner');
  inner.textContent = '';
  const path = 'M4,52 C40,18 62,80 98,46 S150,10 180,50 S240,84 270,44 S330,12 360,52 S420,80 452,40 S520,20 560,56';
  inner.append(sheetHead(course, h('div', { class: 'ms-sub', text: SNAP ? 'Reading the saved topic list…' : 'Asking the MCP for this course\'s topics…' })),
    h('div', { class: 'card-writing ms-writing', html: `<svg viewBox="0 0 570 100"><path d="${path}"/></svg>` }));
}
function renderSheet({ turn = false } = {}) {
  const course = COURSES.find(x => x.id === M.course);
  const inner = $('#msInner');
  const groups = displayTopics(M.course);
  const total = groups.reduce((s, g) => s + g.topics.length, 0);
  inner.textContent = '';
  M.rowKeys = {};
  if (!total) {
    inner.append(sheetHead(course, h('div', { class: 'ms-sub', text: M.topicSource[M.course] === 'offline'
      ? 'The MCP did not answer, and there is no stored reply for this course yet. Try again in a moment.'
      : 'The MCP returned no topics for this course.' })));
    return;
  }
  const head = sheetHead(course, h('div', { class: 'ms-sub', text: `${total} topics, by year from their outcome codes. ${SNAP ? 'Choose one to open.' : 'Choose one to open or write.'}` }));
  const list = h('div', { class: 'ms-list' });
  for (const g of groups) {
    list.append(h('div', { class: 'ms-group' }, h('b', { text: g.label }), h('em', { text: plural(g.topics.length, 'topic', 'topics') })));
    for (const t of g.topics) {
      const code = t.outcomes.length > 1 ? `${t.outcomes[0]}, ${t.outcomes.slice(1).map(o => o.split('-').pop()).join(', ')}` : t.outcomes[0] || '';
      const row = h('button', { class: 'mt', 'data-testid': `menu-topic-${t.n}`, 'data-n': t.n, title: `${t.name} · ${t.outcomes.join(', ')} · ${t.area}`, onclick: () => selectTopic(t.n) },
        h('span', { class: 'mt-n', text: String(t.n + 1) }),
        h('span', { class: 'mt-name' }, h('span', { class: 'mt-t', text: t.name }), h('span', { class: 'mt-code', text: code }), h('i', { class: 'mt-lead' })),
        h('span', { class: 'mt-st' }));
      list.append(row);
    }
  }
  const foot = h('div', { class: 'ms-foot', text: `READY: a question set is ${SNAP ? 'in this copy' : 'on disk'} and every answer in it passed SymPy. None has been reviewed by a teacher.` });
  inner.append(head, list, foot);
  // rows share the space that is left, so five topics and eighteen both fill the page
  const heads = $$('.ms-group', list).reduce((sum, g) => sum + g.offsetHeight, 0);
  const room = foot.offsetTop - 14 - list.offsetTop - heads;
  inner.style.setProperty('--row-h', `${clamp(Math.floor(room / total), 28, 50)}px`);
  updateRows({ quiet: true });
  if (turn) {
    anim(inner, [{ transform: 'translate(24px, 10px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.2,.9,.25,1)' });
  }
}
function stateCell(info) {
  const { state, ready, active } = info;
  if (state === 'none') return { key: 'none', state, html: '<span class="st-none">not written yet</span>' };
  if (state === 'failed') return { key: 'failed', state, html: '<span class="st-failed">FAILED</span>' };
  const sets = ready.length ? `<span class="st-ready"><i class="stack"></i>READY<em>${plural(ready.length, 'set', 'sets')}</em></span>` : '';
  if (!active) return { key: `ready:${ready.length}`, state, html: sets };
  const label = { queued: 'QUEUED', writing: 'WRITING', checking: 'CHECKING', repairing: 'REPAIRING' }[active.state];
  const busy = `<span class="st-busy${active.state === 'queued' ? ' queued' : ''}"><i class="dot"></i>${label}<b class="mt-clock" data-job="${esc(active.id)}"></b></span>`;
  return { key: `${ready.length}:${active.state}`, state: ready.length ? 'ready' : active.state, html: ready.length ? `<span class="st-pair">${sets}${busy}</span>` : busy };
}
function updateRows({ quiet = false } = {}) {
  const groups = displayTopics(M.course);
  for (const g of groups) for (const t of g.topics) {
    const row = $(`.mt[data-n="${t.n}"]`);
    if (!row) continue;
    row.classList.toggle('sel', sameTopic(t.name, M.topic));
    const info = topicInfo(M.course, t);
    const cell = stateCell(info);
    const was = M.rowKeys[t.n];
    if (was === cell.key) continue;
    M.rowKeys[t.n] = cell.key;
    row.dataset.state = cell.state;
    if (info.active) row.dataset.job = info.active.state; else delete row.dataset.job;
    const st = row.querySelector('.mt-st');
    st.innerHTML = cell.html;
    if (!quiet && was !== undefined) {
      anim(st, [{ transform: 'rotateX(80deg)', opacity: 0.2 }, { transform: 'none', opacity: 1 }], { duration: 360, easing: 'cubic-bezier(.3,1.4,.5,1)' });
      if (cell.key.startsWith('ready') && !String(was).startsWith('ready') && !String(was).match(/^[1-9]/)) {
        anim(row, [{ backgroundColor: 'rgba(210, 39, 28, .22)' }, { backgroundColor: 'rgba(210, 39, 28, 0)' }], { duration: 1600, easing: 'ease-out' });
      }
    }
  }
  markSelected();
  updateClocks();
}
function markSelected() {
  $$('.mt-circle').forEach(c => c.remove());
  const row = $('.mt.sel');
  if (!row) return;
  const sv = svg('svg', { class: 'mt-circle', viewBox: '0 0 60 46' });
  const p = svg('path', { d: ellipsePath(30, 23, 24, 17, 3 + (+row.dataset.n % 5)) });
  sv.append(p);
  row.querySelector('.mt-n').append(sv);
  return p;
}
function selectTopic(n) {
  const t = (M.topics[M.course] || []).find(x => x.n === n);
  if (!t) return;
  M.topic = t.name;
  updateRows({ quiet: true });
  const p = $('.mt-circle path');
  if (p) drawPath(p, 360);
  renderSide();
}

// ---- the right: what you can do with the chosen topic
function renderSide({ force = false } = {}) {
  const side = $('#menuSide');
  const t = selectedTopic();
  const info = t ? topicInfo(M.course, t) : null;
  const kind = !t ? 'intro' : info.ready.length ? 'ready' : info.active ? 'busy' : info.failed ? 'failed' : 'write';
  const key = !t ? `intro:${M.course}:${jobSig()}` : [M.course, t.name, kind, info.ready.map(f => f.id).join(','), info.active ? info.active.id : '', info.failed ? info.failed.id : ''].join('|');
  if (!force && key === M.sideKey) { updateProgress(); return; }
  M.sideKey = key;
  const panel = kind === 'intro' ? sideIntro() : kind === 'ready' ? sideReady(t, info) : kind === 'busy' ? sideBusy(t, info) : kind === 'failed' ? sideFailed(t, info) : sideWrite(t);
  const old = [...side.children];
  // the outgoing panel is only a picture now: no clicks, no test ids
  old.forEach(o => { o.inert = true; o.querySelectorAll('[data-testid]').forEach(e => e.removeAttribute('data-testid')); });
  side.append(panel);
  anim(panel, [{ opacity: 0, transform: 'translate(36px, -6px) rotate(1deg)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.9,.25,1)' });
  old.forEach(o => anim(o, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translate(-24px, 24px) rotate(-2deg)' }], { duration: 300, easing: 'ease-in', fill: 'forwards' }).then(() => o.remove()));
  fitSlips(panel);
  updateProgress();
}
function sideHead(label, em) {
  return h('div', { class: 'side-head' }, label, em ? h('em', { text: em }) : null);
}
const JOB_LABEL = { queued: 'QUEUED', writing: 'WRITING', checking: 'CHECKING', repairing: 'REPAIRING', done: 'READY', failed: 'FAILED' };
function jobsBlock() {
  const active = M.jobs.filter(j => ACTIVE_JOB.has(j.state));
  const rest = M.jobs.filter(j => !ACTIVE_JOB.has(j.state)).slice(-Math.max(0, 5 - active.length)).reverse();
  const rows = [...active, ...rest].map(j => {
    const c = COURSES.find(x => x.id === j.course);
    const right = ACTIVE_JOB.has(j.state) ? h('b', { class: 'mt-clock', 'data-job': j.id })
      : h('span', { text: `${clock(j.elapsed)}${j.cost != null ? ` · US$${j.cost.toFixed(2)}` : ''}` });
    return h('button', { class: `mj is-${j.state}`, 'data-job': j.id, onclick: () => (c ? selectCourse(j.course, { topic: j.topic }) : null) },
      h('span', { class: 'mj-st', text: JOB_LABEL[j.state] || j.state }),
      h('span', { class: 'mj-t' }, h('b', { text: j.topic || j.id }), h('em', { text: c ? c.short : j.id })),
      h('span', { class: 'mj-r' }, right));
  });
  return h('div', { class: 'mjobs' },
    sideHead('WRITING DESK', `jobs on this machine · at most ${M.maxRunning} at once`),
    rows.length ? h('div', { class: 'mj-list' }, rows) : h('div', { class: 'mj-empty', text: 'Nothing is being written. A topic marked “not written yet” can be written from here.' }));
}
function sideIntro() {
  return h('div', { class: 'ms-panel' },
    sideHead('HOW THIS WORKS', 'one topic, many ways to ask it'),
    h('div', { class: 'mcard' },
      h('div', { class: 'card-tab' }, 'Choose a paper', h('span', { text: SNAP ? 'question_types · saved' : 'question_types · live' })),
      h('h3', { class: 'card-title', text: 'Pick a topic' }),
      h('p', { class: 'mc-p', html: '<b>Ready</b> topics open straight onto the dial. Where a topic has more than one question set, you choose which one.' }),
      h('p', { class: 'mc-p', html: SNAP
        ? '<b>Not written yet</b> topics are written in the laptop version: Claude writes the questions from the MCP\'s recipes, and SymPy checks every answer before the set is added.'
        : '<b>Not written yet</b> topics can be written here, one at a time: Claude writes the questions from the MCP\'s recipes, and SymPy checks every answer before the set is added.' }),
      h('p', { class: 'mc-p', html: 'The MCP gives recipes, common errors and checks of a paper\'s blueprint. It writes no questions and checks no maths.' }),
      h('div', { class: 'card-check mc-check' }, h('span', { class: 'ck-mark', text: '!' }), h('span', { class: 'ck-v', text: 'Machine-checked, not yet teacher-reviewed.' }))),
    SNAP ? null : jobsBlock());
}
function familySlip(f, i, total) {
  const here = F && F._dir === f.id;
  const paper = f.paper === 'paper.tex' ? 'printable paper' : f.printable ? 'printable test' : 'no paper yet';
  return h('div', { class: `mf paper${here ? ' current' : ''}`, 'data-family': f.id },
    h('div', { class: 'mf-top' }, h('span', { class: 'mf-set', text: total > 1 ? `Question set ${i + 1} of ${total}` : 'Question set' }), h('span', { class: 'mf-id', text: f.id })),
    h('div', { class: 'mf-q' }, h('b', { text: 'The base question' }), f.marks ? ` (${plural(f.marks, 'mark', 'marks')})` : ''),
    h('div', { class: 'mf-stem', html: prose(f.stem || '') }),
    h('div', { class: 'mf-meta' },
      h('span', { class: 'mf-chip', text: `${f.moves.length} ways to ask it` }),
      f.printable === null ? null : h('span', { class: `mf-chip${f.printable ? '' : ' off'}`, text: paper })),
    h('div', { class: 'mf-foot' },
      h('span', { class: 'mf-note', text: 'machine-checked, not yet teacher-reviewed' }),
      h('button', { class: 'mf-open', 'data-testid': `menu-open-${f.id}`, onclick: () => openFamily(f.id) },
        h('span', { text: here ? 'Back to this set' : 'Open on the dial' }), h('i', { text: '→' }))));
}
function fitSlips(panel) {
  const list = $('.mf-list', panel);
  if (!list) return;
  const used = [...panel.children].filter(c => c !== list).reduce((s, c) => s + c.offsetHeight + 16, 0);
  list.style.maxHeight = `${Math.max(260, 916 - used)}px`;
}
function sideReady(t, info) {
  const slips = info.ready.map((f, i) => familySlip(f, i, info.ready.length));
  const foot = SNAP ? null : info.active ? progressBlock(t, info.active, { compact: true })
    : writeBlock(t, { another: true, failed: info.failed });
  return h('div', { class: 'ms-panel' },
    sideHead('QUESTION SETS', `${t.name} · ${plural(info.ready.length, 'set', 'sets')} ${SNAP ? 'in this copy' : 'on disk'}`),
    h('div', { class: 'mf-list' }, slips),
    foot);
}
function sideWrite(t) {
  return h('div', { class: 'ms-panel' }, sideHead('NOT WRITTEN YET', t.name), SNAP ? laptopNote(t) : writeBlock(t));
}
function laptopNote(t) {
  return h('div', { class: 'mw mcard' },
    h('div', { class: 'card-tab' }, 'Not in this copy', h('span', { text: 'laptop version' })),
    h('h3', { class: 'card-title', text: 'Not written yet' }),
    h('p', { class: 'mc-p', html: `This shared copy has no question set for <i>${esc(t.name)}</i>.` }),
    h('p', { class: 'mc-p', text: 'New topics are written in the laptop version: Claude writes them from the MCP\'s recipes, and SymPy checks every answer before the set is added.' }));
}
function sideBusy(t, info) {
  return h('div', { class: 'ms-panel' }, sideHead('WRITING', t.name), progressBlock(t, info.active));
}
function sideFailed(t, info) {
  return h('div', { class: 'ms-panel' }, sideHead('NOT WRITTEN YET', t.name), progressBlock(t, info.failed), writeBlock(t, { retry: true }));
}
function historyLine() {
  const hst = M.history;
  if (!hst || !hst.cost || !hst.minutes) return '';
  const [m0, m1] = hst.minutes;
  const mins = Math.round(m0) === Math.round(m1) ? `${Math.round(m0)}` : `${Math.max(1, Math.round(m0))}–${Math.round(m1)}`;
  const [c0, c1] = hst.cost;
  const cost = c0 === c1 ? `US$${c0.toFixed(2)}` : `US$${c0.toFixed(2)}–${c1.toFixed(2)}`;
  return `${plural(hst.runs, 'topic', 'topics')} written on this machine so far took ${mins} minutes and ${cost} each; repair rounds cost more.`;
}
function writeBlock(t, { another = false, retry = false, failed = null } = {}) {
  const label = retry ? 'Try again' : another ? 'Write another question set' : 'Write this topic';
  const btn = h('button', { class: 'mw-btn', 'data-testid': `menu-write-${t.n}`, onclick: e => writeTopic(t, e.currentTarget) },
    h('span', { class: 'mw-label', text: label }),
    h('span', { class: 'mw-price', text: 'about 4 minutes · about US$1 of AI usage' }));
  const err = h('div', { class: 'mw-err' });
  if (another || retry) {
    const head = retry ? 'Try this topic again?' : 'Want a different question?';
    const body = M.noJobs ? 'This server was started before topic writing existed: restart node server/server.mjs to write topics.'
      : retry ? 'A fresh run from the MCP\'s recipes. The failed attempt stays on disk and is never offered as ready.'
      : failed ? `The last attempt failed: ${failed.reason || 'see the log'}` : 'Claude writes a new set for this topic from the MCP\'s recipes; SymPy checks every answer.';
    return h('div', { class: 'mw compact' }, h('div', { class: 'mw-text' }, h('b', { text: head }), h('span', { text: body })), btn, err);
  }
  const hist = historyLine();
  return h('div', { class: 'mw mcard' },
    h('div', { class: 'card-tab' }, 'Write', h('span', { text: 'gen-family.mjs · claude -p · verify.py' })),
    h('h3', { class: 'card-title', text: 'Write this topic' }),
    h('p', { class: 'mc-p', html: `Claude writes a question family for <i>${esc(t.name)}</i> from the MCP's recipes: a base question, nine other ways to ask it, a ghost student's working and bugs to plant.` }),
    h('p', { class: 'mc-p', html: 'SymPy checks every answer and the file\'s structure. Anything that fails goes back to Claude for up to three repair rounds; if it still fails, nothing is added.' }),
    h('div', { class: 'mw-row' }, btn),
    hist ? h('p', { class: 'mw-hist', text: hist }) : null,
    M.noJobs ? h('p', { class: 'mw-err', text: 'This server was started before topic writing existed: restart node server/server.mjs to write topics.' }) : null,
    h('p', { class: 'mw-small', text: `Nothing starts until you press it. One job per topic; at most ${M.maxRunning} run at once and the rest wait their turn. The new set is machine-checked, not teacher-reviewed.` }),
    err);
}
async function writeTopic(t, btn) {
  if (btn.disabled) return;
  btn.disabled = true;
  btn.classList.add('pressed');
  const err = btn.parentElement.parentElement.querySelector('.mw-err') || btn.parentElement.querySelector('.mw-err');
  try {
    const r = await fetch(new URL('/api/generate', location.href), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ course: M.course, topic: t.name }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 404 || r.status === 405) throw new Error('this server has no /api/generate yet: restart it with node server/server.mjs');
    if (!r.ok && !(r.status === 409 && j.job)) throw new Error(j.error || `HTTP ${r.status}`);
    await loadStatus();
    await loadFamilies();
    refreshMenu();
  } catch (e) {
    btn.disabled = false;
    btn.classList.remove('pressed');
    if (err) err.textContent = `Could not start: ${e.message}`;
  }
}

const STEPS = [['queued', 'Queued'], ['writing', 'Writing'], ['checking', 'Checking'], ['repairing', 'Repairing'], ['done', 'Ready']];
function progressBlock(t, job, { compact = false } = {}) {
  return h('div', { class: `mp mcard${compact ? ' compact' : ''}`, 'data-job': job.id },
    h('div', { class: 'card-tab' }, h('b', { class: 'mp-tab' }), h('span', { text: job.external ? `${job.id} · started outside this page` : job.id })),
    h('h3', { class: 'card-title mp-title' }),
    h('div', { class: 'mp-clock' }, h('b'), h('span')),
    h('ol', { class: 'mp-steps' }, STEPS.map(([k, label]) => h('li', { 'data-step': k }, h('i'), h('span', { text: label })))),
    h('div', { class: 'mp-bar' }, h('i')),
    h('p', { class: 'mp-what' }),
    h('pre', { class: 'mp-log' }),
    compact ? null : h('p', { class: 'mw-small mp-note', text: 'The job runs in this machine\'s server, not in the page: you can reload or leave and come back.' }));
}
function jobSecs(job) {
  return job.elapsed + (ACTIVE_JOB.has(job.state) ? (performance.now() - job.at) / 1000 : 0);
}
function updateClocks() {
  for (const el of $$('.mt-clock[data-job]')) {
    const job = M.jobs.find(j => j.id === el.dataset.job);
    el.textContent = job && job.state !== 'queued' ? ` ${clock(jobSecs(job))}` : '';
  }
  for (const el of $$('.mp[data-job]')) {
    const job = M.jobs.find(j => j.id === el.dataset.job);
    if (!job) continue;
    const secs = jobSecs(job);
    $('.mp-clock b', el).textContent = job.state === 'queued' ? '' : clock(secs);
    $('.mp-clock span', el).textContent = job.state === 'done' ? 'done' : job.state === 'failed' ? 'stopped' : job.state === 'queued' ? `waiting ${clock(job.queuedFor + (performance.now() - job.at) / 1000)}` : `of about ${clock(EST_SECS)}`;
    const frac = job.state === 'done' ? 1 : job.state === 'queued' || job.state === 'failed' ? 0 : Math.min(0.92, secs / EST_SECS);
    $('.mp-bar i', el).style.width = `${(frac * 100).toFixed(1)}%`;
  }
}
function updateProgress() {
  for (const el of $$('.mp[data-job]')) {
    const job = M.jobs.find(j => j.id === el.dataset.job);
    if (!job) continue;
    el.classList.toggle('failed', job.state === 'failed');
    $('.mp-tab', el).textContent = { failed: 'Failed', queued: 'Queued', done: 'Done' }[job.state] || (job.another ? 'Writing another set' : 'Writing');
    $('.mp-title', el).textContent = {
      queued: 'Waiting in the queue', writing: 'Writing the questions', checking: 'Checking every answer',
      repairing: `Repairing: round ${job.round || 1} of ${job.rounds || 3}`, done: 'Ready to open', failed: 'Could not write this topic',
    }[job.state] || job.state;
    const order = STEPS.map(s => s[0]);
    const at = job.state === 'failed' ? -1 : order.indexOf(job.state);
    $$('.mp-steps li', el).forEach((li, i) => {
      const k = li.dataset.step;
      const skipped = k === 'repairing' && !job.round && at > i;
      li.className = at < 0 ? '' : i < at ? (skipped ? 'skip' : 'past') : i === at ? 'now' : '';
    });
    const ahead = M.jobs.filter(j => j.state === 'queued' && j.queuedAt <= job.queuedAt && j.id !== job.id).length;
    const what = {
      queued: `Waiting for a free slot: at most ${M.maxRunning} topics are written at once${ahead ? `, and ${plural(ahead, 'job is', 'jobs are')} ahead of this one` : ''}.`,
      writing: 'Claude is writing the family from the MCP\'s recipes: question_types, syllabus_content and one transform_question per move.',
      checking: 'SymPy is checking every answer, and the file\'s structure is being checked.',
      repairing: `Repair round ${job.round || 1} of ${job.rounds || 3}: the failures went back to Claude to fix.`,
      done: 'Every answer passed SymPy. The set is on disk and ready to open.',
      failed: job.reason || 'The generator stopped without a reason.',
    }[job.state] || '';
    $('.mp-what', el).textContent = what;
    $('.mp-log', el).textContent = (job.log || []).filter(l => l.trim()).slice(-5).join('\n')
      || (job.state === 'queued' ? 'Nothing yet: the generator starts when a slot frees.' : 'Starting…');
  }
  updateClocks();
}

function updateMenuStatus() {
  const ready = M.families.filter(f => (f.state || 'ready') === 'ready').length;
  const writing = M.jobs.filter(j => ACTIVE_JOB.has(j.state) && j.state !== 'queued').length;
  const queued = M.jobs.filter(j => j.state === 'queued').length;
  if (SNAP) {
    $('#menuStatus b').textContent = plural(ready, 'question set', 'question sets');
    $('#menuStatus span').textContent = 'in this shared copy';
    return;
  }
  $('#menuStatus b').textContent = `${plural(ready, 'question set', 'question sets')} on disk`;
  $('#menuStatus span').textContent = writing || queued ? `writing ${writing}${queued ? ` · queued ${queued}` : ''}` : 'nothing being written';
  $('#menuStatus').classList.toggle('busy', !!(writing || queued));
}
function refreshMenu() {
  if (!M.open || !M.course) return;
  updateMenuStatus();
  updateRows();
  updateCourses();
  renderSide();
  updateProgress();
}
function startPolling() {
  stopPolling();
  if (SNAP) return;
  const loop = async () => {
    if (!M.open) return;
    const before = jobSig();
    await loadStatus();
    if (M.noJobs) return; // an older server: nothing to poll
    if (jobSig() !== before) await loadFamilies();
    if (!M.open) return;
    refreshMenu();
    M.timer = setTimeout(loop, M.jobs.some(j => ACTIVE_JOB.has(j.state)) ? 1500 : 4000);
  };
  M.timer = setTimeout(loop, 1500);
  M.tick = setInterval(updateClocks, 1000);
}
function stopPolling() {
  clearTimeout(M.timer);
  clearInterval(M.tick);
  M.timer = null;
  M.tick = null;
}

function openMenu({ push = true } = {}) {
  if (M.open) return M.readyP;
  if (push && familyParam()) {
    if (SNAP) location.hash = '';
    else history.pushState({ menu: 1 }, '', urlFor(null));
  }
  M.open = true;
  root.classList.add('menu-open');
  root.classList.toggle('no-family', !F);
  hideTip();
  Object.values(pens).forEach(p => p.hide());
  if (S.solutionOpen) { S.solutionOpen = false; $('#solution').classList.remove('open'); $('#solutionTab').setAttribute('aria-pressed', 'false'); }
  const back = $('#menuBack');
  back.hidden = !F;
  if (F) back.querySelector('span').textContent = `Back to ${F.topic}`;
  if (!$('#mcList').children.length) renderCourses();
  const course = M.course || (F && COURSES.some(c => c.id === F.course) ? F.course : 'advanced');
  const topic = M.topic || (F ? F.topic : null);
  anim($('#menuSheet'), [{ transform: 'translate(70px, 36px) rotate(1.8deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 560, easing: 'cubic-bezier(.2,.9,.25,1)' });
  anim($('#menuCourses'), [{ opacity: 0, transform: 'translateX(-24px)' }, { opacity: 1, transform: 'none' }], { duration: 460, easing: 'ease-out' });
  M.readyP = (async () => {
    await Promise.all([loadFamilies(), loadStatus()]);
    M.course = null;
    await selectCourse(course, { topic });
  })();
  startPolling();
  return M.readyP;
}
function closeMenu({ push = true } = {}) {
  if (!M.open || !F) return;
  M.open = false;
  stopPolling();
  root.classList.remove('menu-open', 'no-family');
  if (push) {
    if (SNAP) location.hash = F._dir;
    else history.pushState({}, '', urlFor(F._dir));
  }
  anim($('#sheetHolder'), [{ transform: 'translate(-50px, 20px) rotate(-1.2deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 460, easing: 'cubic-bezier(.2,.9,.25,1)' });
}
async function openFamily(id) {
  if (F && F._dir === id) {
    closeMenu();
    if (S.scene !== 1) goto(1);
    return;
  }
  stopPolling();
  const slip = $(`.mf[data-family="${CSS.escape(id)}"]`);
  if (slip) anim(slip, [{ transform: 'none' }, { transform: 'translate(-60px, -10px) rotate(-1.5deg) scale(1.03)' }], { duration: 260, easing: 'ease-in', fill: 'forwards' });
  await anim($('#menu'), [{ opacity: 1 }, { opacity: 0 }], { duration: 260, delay: 80, easing: 'ease-in', fill: 'forwards' });
  if (SNAP) location.hash = id; // the hashchange below loads it
  else location.assign(urlFor(id));
}

$('#home').addEventListener('click', () => openMenu());
$('#changeTopic').addEventListener('click', () => openMenu());
$('#menuBack').addEventListener('click', () => closeMenu());
// the address names the family: ?family= in the live app, #<family> in the snapshot
addEventListener(SNAP ? 'hashchange' : 'popstate', () => {
  const fam = familyParam();
  if (!fam) { openMenu({ push: false }); return; }
  if (F && fam === F._dir) { closeMenu({ push: false }); return; }
  location.reload();
});

// ---------------------------------------------------------------- wiring
$$('.scene-tab').forEach(t => t.addEventListener('click', () => goto(+t.dataset.scene)));
$('#solutionTab').addEventListener('click', () => toggleSolution());
$('[data-testid="seed-up"]').addEventListener('click', () => { if (S.scene === 4) setSeed(S.seed + 1); });
$('[data-testid="seed-down"]').addEventListener('click', () => { if (S.scene === 4 && S.seed > 0) setSeed(S.seed - 1); });
$('#lever').addEventListener('click', doPrint);
$('#guideToggle').addEventListener('click', toggleGuide);
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (M.open) {
    if (e.key === 'Escape' && F) closeMenu();
    return;
  }
  if (S.scene === 1 && e.key === 'ArrowRight') { e.preventDefault(); stepMove(1); }
  else if (S.scene === 1 && e.key === 'ArrowLeft') { e.preventDefault(); stepMove(-1); }
  else if (e.key === 's' || e.key === 'S') toggleSolution();
  else if (/^[1-4]$/.test(e.key)) goto(+e.key);
  else if (S.scene === 4 && e.key === 'ArrowUp') setSeed(S.seed + 1);
  else if (S.scene === 4 && e.key === 'ArrowDown' && S.seed > 0) setSeed(S.seed - 1);
});

function fallbackCharges() {
  const names = [F.ghost && F.ghost.errorName, ...((F.plant && F.plant.options) || []).map(o => o.errorName)].filter(Boolean);
  return [...new Set(names)].map(raw => ({ raw, display: raw.replace(/^([a-z])/, m => m.toUpperCase()), key: P.normalizeErr(raw), bullet: 0 }));
}

async function init() {
  if (DEMO) document.body.classList.add('demo');
  for (let i = 0; i < 100 && !window.katex; i++) await sleep(30);
  let want = familyParam();
  if (SNAP) {
    // web fonts in before anything is measured; never wait more than 3 s for them
    await Promise.race([Promise.all((SNAP.fonts || []).map(f => document.fonts.load(f).catch(() => null))), sleep(3000)]);
    if (want) { await loadFamilies(); if (!M.families.some(f => f.id === want)) want = null; }
  }
  if (!want) {
    // no family in the address: the menu is the page
    await openMenu({ push: false });
    try { await document.fonts.ready; } catch { /* ignore */ }
    readyResolve(true);
    return;
  }
  F = await loadFamily();
  root.classList.remove('no-family');
  if (M.open) { $('#menuBack').hidden = false; $('#menuBack span').textContent = `Back to ${F.topic}`; }
  S.family = F._id;
  $('#courseName').textContent = F.courseName || F.course;
  $('#topicName').textContent = F.topic;
  $('#outcomeCode').textContent = `${F.outcome || ''} · family ${F._id}`;
  buildBoard();
  buildDial();
  const qt = mcp('question_types', { course: F.course, topic: F.topic }, t => `${P.parseCommonErrors(t).length} common errors`)
    .then(r => { S.charges = P.parseCommonErrors(r.text); S.chargesSource = r.saved ? 'saved' : r.cached ? 'cached' : 'live'; })
    .catch(() => { S.charges = []; });
  await goto(1, { first: true });
  await qt;
  if (!S.charges.length) { S.charges = fallbackCharges(); S.chargesSource = 'family'; }
  buildCharges();
  try { await document.fonts.ready; } catch { /* ignore */ }
  readyResolve(true);
}
init().catch(err => {
  console.error(err);
  $('#paperContent').innerHTML = `<p style="font:22px var(--serif)">Could not start: ${esc(err.message)}</p>`;
});
