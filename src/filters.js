/* ---------------------------------------------------------------
   filters.js — Todoist-style filter query language.
   Grammar:  expr := or ;  or := and ('|' and)* ;  and := unary ('&' unary)*
             unary := '!' unary | '(' expr ')' | atom
   Atoms: today, overdue, tomorrow, no date, no time, no label, no priority,
          no deadline, recurring, subtask, completed, blocked, blocking,
          p1..p4, #Project, ##Project (incl. sub-projects), @label, /Section,
          search: text, due: <phrase>, due before: <phrase>, due after: <phrase>,
          deadline: <phrase>, created: <phrase>, N days, next N days,
          duration > 60, duration < 30, est > 2h
   --------------------------------------------------------------- */
import { today, addDays, dayDiff, ymd } from './util.js';
import { state, isBlocked, dependents, subprojects } from './store.js';
import { parseDatePhrase } from './nlp.js';

/* ------------------------------ lexer ------------------------------ */
function lex(src) {
  const out = []; let i = 0;
  const s = String(src);
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '(' || c === ')') { out.push({ t: c }); i++; continue; }
    if (c === '|' || c === ',') { out.push({ t: '|' }); i++; continue; }
    if (c === '&') { out.push({ t: '&' }); i++; continue; }
    if (c === '!' && s[i + 1] !== '!') { out.push({ t: '!' }); i++; continue; }
    // atom: read until a top-level operator; allow quoted segments
    let j = i, buf = '';
    while (j < s.length) {
      const ch = s[j];
      if (ch === '"') { const end = s.indexOf('"', j + 1); if (end < 0) { buf += s.slice(j + 1); j = s.length; break; } buf += s.slice(j + 1, end); j = end + 1; continue; }
      if ('()|&,'.includes(ch)) break;
      if (ch === '!' && buf.trim()) break;
      buf += ch; j++;
    }
    const val = buf.trim();
    if (val) out.push({ t: 'atom', v: val });
    i = j === i ? i + 1 : j;
  }
  return out;
}

/* ------------------------------ parser ----------------------------- */
export function compileFilter(query) {
  const toks = lex(query || '');
  let pos = 0;
  const peek = () => toks[pos];
  const eat = (t) => (toks[pos]?.t === t ? toks[pos++] : null);

  function parseOr() {
    let left = parseAnd();
    while (eat('|')) { const r = parseAnd(); const l = left; left = (t, ctx) => l(t, ctx) || r(t, ctx); }
    return left;
  }
  function parseAnd() {
    let left = parseUnary();
    while (peek() && peek().t !== '|' && peek().t !== ')') {
      if (!eat('&')) { /* implicit AND */ }
      if (!peek() || peek().t === '|' || peek().t === ')') break;
      const r = parseUnary(); const l = left;
      left = (t, ctx) => l(t, ctx) && r(t, ctx);
    }
    return left;
  }
  function parseUnary() {
    if (eat('!')) { const inner = parseUnary(); return (t, ctx) => !inner(t, ctx); }
    if (eat('(')) { const e = parseOr(); if (!eat(')')) throw new Error('A “(” is never closed'); return e; }
    const a = eat('atom');
    // Skipping what doesn't parse used to leave a filter that matched every task, so "((((" listed everything
    if (!a) throw new Error(peek() ? `Something is missing before “${peek().t}”` : 'The filter stops before it finishes');
    return atom(a.v);
  }
  const fn = toks.length ? parseOr() : () => true;
  if (pos < toks.length) throw new Error(`“${toks[pos].v || toks[pos].t}” doesn’t belong there`);
  return (t, ctx = {}) => { try { return !!fn(t, ctx); } catch { return false; } };
}

/* ------------------------------ atoms ------------------------------ */
function atom(raw) {
  const s = raw.trim();
  const low = s.toLowerCase();

  // no X
  if (/^(no|without)\s+(due\s*)?date$/.test(low)) return (t) => !t.due?.date;
  if (/^no\s+time$/.test(low)) return (t) => !t.due?.time;
  if (/^no\s+labels?$/.test(low)) return (t) => !(t.labels || []).length;
  if (/^no\s+priority$/.test(low)) return (t) => t.priority === 4;
  if (/^no\s+deadline$/.test(low)) return (t) => !t.deadline;
  if (/^no\s+(?:duration|estimate)$/.test(low)) return (t) => !t.duration;
  if (/^no\s+description$/.test(low)) return (t) => !t.description?.trim();

  if (low === 'today') return (t) => !!t.due?.date && t.due.date <= today();
  if (low === 'overdue' || low === 'od') return (t) => !!t.due?.date && t.due.date < today();
  if (low === 'tomorrow') return (t) => t.due?.date === addDays(today(), 1);
  if (low === 'yesterday') return (t) => t.due?.date === addDays(today(), -1);
  if (low === 'recurring') return (t) => !!t.due?.recurring;
  if (low === 'deadline') return (t) => !!t.deadline;
  if (low === 'has date' || low === 'scheduled') return (t) => !!t.due?.date;
  if (low === 'estimated') return (t) => !!t.duration;
  if (low === 'subtask') return (t) => !!t.parentId;
  if (low === 'parent' || low === 'has subtasks') return (t) => state.tasks.some((x) => x.parentId === t.id);
  if (low === 'completed' || low === 'done') return (t) => !!t.completed;
  if (low === 'blocked') return (t) => isBlocked(t);
  if (low === 'blocking') return (t) => dependents(t.id).length > 0;
  if (low === 'unblocked' || low === 'ready') return (t) => !isBlocked(t);
  if (low === 'flagged' || low === 'ai') return (t) => !!t.aiMeta?.flags?.length;
  if (/^(deep|light|social)$/.test(low)) return (t) => t.energy === low;
  if (/^p([1-4])$/.test(low)) { const n = +low[1]; return (t) => t.priority === n; }
  if (/^(view all|all)$/.test(low)) return () => true;

  // ## project incl. sub-projects
  let m = s.match(/^##\s*(.+)$/);
  if (m) {
    const p = findProj(m[1]);
    if (!p) return () => false;
    const ids = new Set([p.id]); const walk = (id) => subprojects(id).forEach((c) => { ids.add(c.id); walk(c.id); }); walk(p.id);
    return (t) => ids.has(t.projectId);
  }
  m = s.match(/^#\s*(.+)$/);
  if (m) { const p = findProj(m[1]); return p ? (t) => t.projectId === p.id : () => false; }
  m = s.match(/^@\s*(.+)$/);
  if (m) { const n = m[1].trim().toLowerCase(); return (t) => (t.labels || []).some((l) => l.toLowerCase() === n); }
  m = s.match(/^\/\s*(.+)$/);
  if (m) { const n = m[1].trim().toLowerCase(); return (t) => { const sec = state.sections.find((x) => x.id === t.sectionId); return sec?.name.toLowerCase() === n; }; }

  m = s.match(/^(?:search|text)\s*:\s*(.+)$/i);
  if (m) { const q = m[1].trim().toLowerCase(); return (t) => (t.content + ' ' + (t.description || '')).toLowerCase().includes(q); }

  // duration/estimate comparisons
  m = low.match(/^(?:duration|est|estimate)\s*(>=|<=|>|<|=)\s*(\d+)\s*(m|min|h|hr|hours?)?$/);
  if (m) {
    const mins = +m[2] * (/^h/.test(m[3] || 'm') ? 60 : 1), op = m[1];
    return (t) => { const d = t.duration || 0; return op === '>' ? d > mins : op === '<' ? d < mins : op === '>=' ? d >= mins : op === '<=' ? d <= mins : d === mins; };
  }

  // date comparisons
  m = low.match(/^(due|deadline|created|completed)\s*(before|after|on|<|>|=)?\s*:?\s*(.+)$/);
  if (m && (m[2] || m[1] !== 'due' || parseDatePhrase(m[3]))) return dateAtom(m[1], m[2] || 'on', m[3]);
  m = low.match(/^(due|deadline)\s*:\s*(.+)$/);
  if (m) return dateAtom(m[1], 'on', m[2]);

  // "next 7 days" / "7 days"
  m = low.match(/^(?:next\s+)?(\d+)\s+days?$/);
  if (m) { const n = +m[1]; return (t) => !!t.due?.date && dayDiff(t.due.date, today()) >= 0 && dayDiff(t.due.date, today()) <= n; }

  // bare date phrase
  const d = parseDatePhrase(low);
  if (d) return (t) => t.due?.date === d.date;

  // fallback: free-text search
  const q = low;
  return (t) => (t.content + ' ' + (t.description || '')).toLowerCase().includes(q);
}

function dateAtom(field, op, phrase) {
  const key = field === 'created' ? '__created' : field === 'completed' ? '__completed' : field === 'deadline' ? 'deadline' : '__due';
  const rel = String(phrase).match(/^([+-])\s*(\d+)\s*(day|week|month)s?$/i);
  let target = null;
  if (rel) {
    const n = +rel[2] * (rel[3] === 'week' ? 7 : rel[3] === 'month' ? 30 : 1);
    target = addDays(today(), rel[1] === '-' ? -n : n);
  } else {
    const p = parseDatePhrase(phrase);
    if (!p) return () => false;
    target = p.date;
  }
  const val = (t) => key === '__due' ? t.due?.date : key === '__created' ? ymd(new Date(t.createdAt)) : key === '__completed' ? (t.completedAt ? ymd(new Date(t.completedAt)) : null) : t[key];
  return (t) => {
    const v = val(t); if (!v) return false;
    if (op === 'before' || op === '<') return v < target;
    if (op === 'after' || op === '>') return v > target;
    return v === target;
  };
}
function findProj(name) {
  const n = name.trim().toLowerCase();
  return state.projects.find((p) => p.name.toLowerCase() === n) || state.projects.find((p) => p.name.toLowerCase().startsWith(n));
}

/** Run a query against non-completed tasks (unless the query asks for completed). */
/** The tasks a filter matches. A saved filter that no longer parses matches nothing rather than breaking the page. */
export function runFilter(query) {
  let fn;
  try { fn = compileFilter(query); } catch { return []; }
  const wantsDone = /\b(completed|done)\b/i.test(query || '');
  return state.tasks.filter((t) => (wantsDone || !t.completed) && fn(t));
}

export function validateFilter(query) {
  try { const f = compileFilter(query); state.tasks.slice(0, 5).forEach((t) => f(t)); return { ok: true, count: runFilter(query).length }; }
  catch (e) { return { ok: false, error: e.message }; }
}

export const FILTER_EXAMPLES = [
  { q: 'today | overdue', d: 'Everything on your plate right now' },
  { q: '7 days & p1', d: 'Urgent work in the coming week' },
  { q: '@deep & no date', d: 'Deep work that still needs scheduling' },
  { q: '##Work & !@waiting', d: 'All work items not blocked on someone else' },
  { q: 'blocked', d: 'Tasks waiting on an unfinished dependency' },
  { q: 'no date & !subtask', d: 'Unscheduled top-level tasks' },
  { q: 'duration > 120', d: 'Big rocks — candidates for splitting' },
  { q: 'due before: +14 days & deadline', d: 'Hard deadlines in the next two weeks' },
];
