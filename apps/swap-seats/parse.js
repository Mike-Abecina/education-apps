// Parsers for the MCP's markdown replies and helpers for prose with inline $maths$.
// Pure functions, no DOM: imported by app.js and by the node test in _tests/.

export function parseSSE(body) {
  const text = String(body || '');
  let msg = null;
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) {
    msg = JSON.parse(trimmed);
  } else {
    const dataLines = text.split(/\r?\n/).filter(l => l.startsWith('data:'));
    for (const l of dataLines) {
      const payload = l.slice(5).trim();
      if (!payload) continue;
      try {
        const j = JSON.parse(payload);
        if (j && (j.result || j.error)) { msg = j; break; }
      } catch { /* keep looking */ }
    }
  }
  if (!msg) throw new Error('no data line in reply');
  if (msg.error) throw new Error(msg.error.message || 'MCP error');
  const content = (msg.result && msg.result.content) || [];
  const out = content.filter(c => c && typeof c.text === 'string').map(c => c.text).join('\n');
  if (msg.result && msg.result.isError) throw new Error(out || 'tool error');
  return out;
}

// Split on a separator, ignoring separators inside $...$.
export function splitOutsideMath(s, sep = ';') {
  const parts = [];
  let cur = '';
  let inMath = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && i + 1 < s.length) { cur += ch + s[i + 1]; i++; continue; }
    if (ch === '$') inMath = !inMath;
    if (ch === sep && !inMath) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  parts.push(cur);
  return parts;
}

export function normalizeErr(s) {
  return String(s || '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.;,]+$/, '')
    .toLowerCase();
}

function capFirst(s) {
  return s.replace(/^([a-z])/, m => m.toUpperCase());
}

// Lines of a "## Heading" section, up to the next "## " or "# " heading.
function section(md, heading) {
  const lines = String(md || '').split(/\r?\n/);
  const re = new RegExp('^##\\s+' + heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$', 'i');
  const start = lines.findIndex(l => re.test(l.trim()));
  if (start < 0) return null;
  const out = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^#{1,2}\s/.test(lines[i])) break;
    out.push(lines[i]);
  }
  return out;
}

// "- a; b" bullets with indented continuation lines; stops at the first unindented non-bullet line.
function bullets(lines, { stopAtProse = true } = {}) {
  const items = [];
  let started = false;
  for (const raw of lines) {
    if (/^\s*[-*]\s+/.test(raw) && !/^\s{2,}/.test(raw)) {
      items.push(raw.replace(/^\s*[-*]\s+/, '').trim());
      started = true;
    } else if (started && /^\s+\S/.test(raw) && items.length) {
      items[items.length - 1] += ' ' + raw.trim();
    } else if (raw.trim() === '') {
      if (started && stopAtProse) { /* blank line ends a list only if prose follows */ }
    } else if (started && stopAtProse) {
      break;
    }
  }
  return items;
}

export function parseCommonErrors(md) {
  const lines = section(md, 'Common errors');
  if (!lines) return [];
  const out = [];
  bullets(lines).forEach((b, bi) => {
    for (const piece of splitOutsideMath(b, ';')) {
      const raw = piece.trim().replace(/\.$/, '').trim();
      if (!raw) continue;
      out.push({ raw, display: capFirst(raw), key: normalizeErr(raw), bullet: bi });
    }
  });
  return out;
}

export function findCharge(charges, name) {
  const k = normalizeErr(name);
  let i = charges.findIndex(c => c.key === k);
  if (i < 0) i = charges.findIndex(c => c.key.includes(k) || k.includes(c.key));
  return i;
}

export function parseRecipe(md) {
  const lines = String(md || '').split(/\r?\n/);
  const h = lines.find(l => /^#\s+/.test(l)) || '';
  const titleFull = h.replace(/^#\s+/, '').replace(/^Move:\s*/i, '').trim();
  const m = titleFull.match(/^(.*?)\s*\((.*)\)\s*$/);
  const title = m ? m[1] : titleFull;
  const subtitle = m ? m[2] : '';
  // first prose paragraph after the title
  let summary = '';
  const hi = lines.indexOf(h);
  for (let i = hi + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^#/.test(l)) break;
    if (l.trim() === '') { if (summary) break; continue; }
    summary += (summary ? ' ' : '') + l.trim();
  }
  const stepLines = section(md, 'Steps') || [];
  const steps = [];
  for (const raw of stepLines) {
    const sm = raw.match(/^\s*(\d+)[.)]\s+(.*)$/);
    if (sm && !/^\s{3,}\d/.test(raw)) steps.push(sm[2].trim());
    else if (/^\s+\S/.test(raw) && steps.length) steps[steps.length - 1] += ' ' + raw.trim();
    else if (raw.trim() && steps.length && !/^\s/.test(raw)) break;
  }
  return { title, subtitle, summary, steps };
}

export function parseFix(md) {
  const lines = String(md || '').split(/\r?\n/);
  const i = lines.findIndex(l => /^Fix:\s*$/.test(l.trim()));
  if (i < 0) return [];
  const out = [];
  for (let j = i + 1; j < lines.length; j++) {
    const l = lines[j];
    if (/^\s*-\s+/.test(l) && !/^\s{2,}/.test(l)) out.push(l.replace(/^\s*-\s+/, '').trim());
    else if (/^\s+\S/.test(l) && out.length) out[out.length - 1] += ' ' + l.trim();
    else if (l.trim() === '' && out.length === 0) continue;
    else break;
  }
  return out;
}

export function checkVerdict(md) {
  if (/No problems found/i.test(md)) return 'No problems found';
  const n = parseFix(md).length;
  return n ? `Fix: ${n} line${n === 1 ? '' : 's'}` : 'checked';
}

export function extensionFlag(line) {
  const m = String(line).match(/\((Extension\s*\d)\s*,\s*([A-Z]{2,4}\d?-\d{2}-\d{2})\)/i);
  if (!m) return null;
  return { course: m[1].replace(/\s+/, ' '), code: m[2].toUpperCase() };
}

const PLAN_ROW = /^(\S+)\s+(\d+)\s+marks?\s+(easy|medium|hard)\s+(routine|reasoning)\s+(\S+)\s+(pure|context|unfamiliar)\s+(exact|rounded|–|-|—)\s+(.+?)\s*$/i;

export function parsePlan(md) {
  const text = String(md || '');
  const lines = text.split(/\r?\n/);
  const seedM = text.match(/\bSeed\s+(\d+)/);
  const ach = lines.find(l => /^Achieved:/.test(l.trim()));
  const totalM = text.match(/topic test:\s*(\d+)\s*marks/i) || text.match(/(\d+)\s*marks\./);
  const items = [];
  let inSec = false;
  for (const l of lines) {
    const t = l.trim();
    if (/^Section II\s*$/.test(t)) { inSec = true; continue; }
    if (!inSec) continue;
    if (/^Section\s/.test(t)) break;
    const m = t.match(PLAN_ROW);
    if (m) {
      items.push({
        label: m[1], marks: +m[2], difficulty: m[3].toLowerCase(), demand: m[4].toLowerCase(),
        move: m[5].toLowerCase(), setting: m[6].toLowerCase(),
        answer: /exact|rounded/i.test(m[7]) ? m[7].toLowerCase() : '–', topic: m[8],
      });
    } else if (items.length && t === '') {
      break;
    }
  }
  const achieved = ach ? ach.trim().replace(/^Achieved:\s*/, '') : '';
  const shares = {};
  if (achieved) {
    const rm = achieved.match(/routine\s+(\d+)%/); if (rm) shares.routine = +rm[1];
    const em = achieved.match(/easy\s+(\d+)%,\s*medium\s+(\d+)%,\s*hard\s+(\d+)%/);
    if (em) Object.assign(shares, { easy: +em[1], medium: +em[2], hard: +em[3] });
    const cm = achieved.match(/in context\s+(\d+)%/); if (cm) shares.context = +cm[1];
    const xm = achieved.match(/exact answers\s+(\d+)%/); if (xm) shares.exact = +xm[1];
  }
  return { seed: seedM ? +seedM[1] : null, total: totalM ? +totalM[1] : null, items, achieved, shares };
}

// ---------- the topic list (question_types with only {course}) ----------

// "- Working with functions [fa3d488ed2] (MAV-11-01, MAV-11-02): Functions"
// -> [{ name, ref, outcomes: [codes], area, year: 11 | 12 | null }]
export function parseTopicList(md) {
  const out = [];
  for (const line of String(md || '').split('\n')) {
    const m = line.match(/^- (.+?) \[([0-9a-z]+)\] \(([^)]*)\):\s*(.*)$/i);
    if (!m) continue;
    const outcomes = m[3].split(/,\s*/).filter(Boolean);
    const y = (outcomes[0] || '').match(/^[A-Z0-9]+-(11|12)-/);
    out.push({ name: m[1].trim(), ref: m[2], outcomes, area: m[4].trim(), year: y ? +y[1] : null });
  }
  return out;
}

// ---------- prose with inline maths ----------

// Tokens: { t: 'text'|'math', v: string, sp: boolean (space before) }
export function tokenize(src) {
  const s = String(src || '');
  const segs = [];
  let cur = '';
  let inMath = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && s[i + 1] === '$') { cur += inMath ? '\\$' : '$'; i++; continue; }
    if (ch === '$') {
      if (s[i + 1] === '$') { i++; }
      segs.push({ t: inMath ? 'math' : 'text', v: cur });
      cur = '';
      inMath = !inMath;
      continue;
    }
    cur += ch;
  }
  segs.push({ t: inMath ? 'math' : 'text', v: cur });
  const toks = [];
  let pendingSpace = false;
  for (const seg of segs) {
    if (seg.t === 'math') {
      if (seg.v.trim() === '') continue;
      toks.push({ t: 'math', v: seg.v.trim(), sp: pendingSpace && toks.length > 0 });
      pendingSpace = false;
      continue;
    }
    const v = seg.v;
    if (v === '') continue;
    const re = /(\s+)|([^\s]+)/g;
    let m;
    while ((m = re.exec(v))) {
      if (m[1]) { pendingSpace = true; continue; }
      toks.push({ t: 'text', v: m[2], sp: pendingSpace && toks.length > 0 });
      pendingSpace = false;
    }
  }
  return toks;
}

export function tokEq(a, b) {
  return a.t === b.t && a.v === b.v;
}

// LCS diff: returns [{op:'eq'|'del'|'ins', a?:index, b?:index}]
export function diffTokens(A, B) {
  const n = A.length, m = B.length;
  const L = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      L[i][j] = tokEq(A[i], B[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (tokEq(A[i], B[j])) { ops.push({ op: 'eq', a: i, b: j }); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) { ops.push({ op: 'del', a: i }); i++; }
    else { ops.push({ op: 'ins', b: j }); j++; }
  }
  while (i < n) ops.push({ op: 'del', a: i++ });
  while (j < m) ops.push({ op: 'ins', b: j++ });
  return ops;
}

export function shortArgs(tool, args) {
  const a = args || {};
  switch (tool) {
    case 'question_types': {
      const topic = a.topic || (a.topics || []).join(', ');
      return `{${a.course}${topic ? `, ${topic}` : ', topic list'}}`;
    }
    case 'transform_question': return `{${a.move}, ${a.course}, ${(a.topics || []).join(', ')}}`;
    case 'check_exam': {
      const it = (a.items || [])[0] || {};
      const uses = (it.uses || []).slice(0, 2).join(', ');
      return `{${a.course}, Q${it.label} ${it.marks}m, ${it.move}${uses ? ', uses: ' + uses : ''}}`;
    }
    case 'plan_exam': return `{${a.course}, ${a.kind}, ${a.total_marks} marks, seed ${a.seed}}`;
    default: return JSON.stringify(a).slice(0, 60);
  }
}
