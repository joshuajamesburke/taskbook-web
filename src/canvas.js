/* ---------------------------------------------------------------
   canvas.js — assignments from Canvas, offered in Incoming.

   Every school runs its own Canvas, so there is no "sign in with
   Canvas" button that works everywhere. Two ways in instead, both read
   through the Worker because Canvas won't answer a browser on another
   site directly:
   - the calendar feed link (Canvas → Calendar → Calendar Feed): works
     at any school, read-only, gives titles, courses and due dates;
   - a personal access token with the school's Canvas address: adds
     submission status, so handed-in work ticks itself off.
   Both are kept in this browser only (localStorage), never in state,
   so they don't travel to the account copy.

   New assignments wait in Incoming for a yes, with their description
   (the feed and the course lists carry it; a planner item is looked up
   once, when it is first offered). Once accepted, a task follows
   Canvas: a moved due date moves it (unless the user moved it first),
   and a submission completes it.
   --------------------------------------------------------------- */
import { count } from './metrics.js';
import { ymd, pad, today, addDays } from './util.js';
import { state, save, emit, toggleTask } from './store.js';
import { supabaseToken, sync } from './sync.js';
import { addIncoming, dropIncoming } from './incoming.js';
import { toast } from './ui/shell.js';

const META = 'taskbook.canvas';    // { feed, base, token, lastAt } — this browser only, never uploaded
// Assignments change a few times a week, not a minute: half-hourly keeps Incoming fresh without leaning on a school's server.
const EVERY = 30 * 60 * 1000;

/** status: 'off' | 'idle' | 'syncing' | 'error' */
export const canvas = { status: 'off', lastAt: null, error: null, last: 0 };

const listeners = new Set();
export const onCanvasChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
function setStatus(s, error = null) {
  canvas.status = s; canvas.error = error;
  listeners.forEach((f) => f());
}

const readMeta = () => { try { return JSON.parse(localStorage.getItem(META)) || {}; } catch { return {}; } };
const writeMeta = (m) => { try { localStorage.setItem(META, JSON.stringify(m)); } catch { /* private mode */ } };
export const canvasMeta = () => { const m = readMeta(); return { feed: !!m.feed, token: !!m.token, base: m.base || '' }; };

async function viaWorker(path, body) {
  const jwt = await supabaseToken();
  if (!jwt) throw new Error('sign in to Taskbook first');
  let res;
  try {
    res = await fetch(path, { method: 'POST', headers: { authorization: `Bearer ${jwt}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw new Error('you seem to be offline'); }
  if (!res.headers.get('content-type')?.includes('json')) throw new Error('Canvas needs Taskbook’s server, which this copy doesn’t have');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `request failed (HTTP ${res.status})`);
  return data;
}

/** An assignment's description as plain text: Canvas writes it in HTML, and the feed sometimes wraps it in junk. */
const MAX_DESC = 2000;
function plain(text, html = false) {
  let s = String(text || '');
  if (html) {
    s = s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d|tr)>/gi, '\n')
      .replace(/<li[^>]*>/gi, '• ').replace(/<[^>]+>/g, '');
    s = s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');
  }
  s = s.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return s.length > MAX_DESC ? s.slice(0, MAX_DESC - 1).trimEnd() + '…' : s;
}

/* ---------------- the calendar feed ---------------- */
const unescapeIcs = (v) => v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');

/** A due time of 11:59 PM or midnight just means "that day": keep the date, so it isn't a timed event at midnight. */
function dayAndTime(d) {
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return { date: ymd(d), time: time === '23:59' || time === '00:00' ? null : time };
}

function whenIcs(prop) {
  if (!prop) return { date: null, time: null };
  const v = prop.value;
  if (/VALUE=DATE/.test(prop.params) || /^\d{8}$/.test(v)) return { date: `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`, time: null };
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})\d{2}(Z?)$/);
  if (!m) return { date: null, time: null };
  const d = m[6] ? new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5])) : new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]);
  return dayAndTime(d);
}

/** Assignments in a Canvas calendar feed. Class meetings and other events aren't work to do, so they're left out. */
export function parseFeed(text) {
  const lines = String(text).replace(/\r?\n[ \t]/g, '').split(/\r?\n/);   // unfold continued lines first
  const events = [];
  let ev = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') ev = {};
    else if (line === 'END:VEVENT') { if (ev) events.push(ev); ev = null; }
    else if (ev) {
      const i = line.indexOf(':');
      if (i < 0) continue;
      const [name, ...params] = line.slice(0, i).split(';');
      ev[name] = { value: unescapeIcs(line.slice(i + 1)), params: params.join(';') };
    }
  }
  return events.map((e) => {
    const id = (e.UID?.value || '').match(/assignment-(\d+)/)?.[1];
    if (!id) return null;
    const summary = e.SUMMARY?.value || 'Assignment';
    const named = summary.match(/^(.*?)\s*\[([^\]]+)\]\s*$/);       // "Essay draft [ENG 101]"
    const { date, time } = whenIcs(e.DTSTART);
    return {
      key: `canvas:${id}`, title: (named ? named[1] : summary).trim(), course: named ? named[2].trim() : 'Canvas', due: date, time,
      link: e.URL?.value || null, done: false, description: plain(e.DESCRIPTION?.value),
    };
  }).filter(Boolean);
}

/* ---------------- the API, with a token ---------------- */
function whenIso(iso) {
  if (!iso) return { date: null, time: null };
  const d = new Date(iso);
  return isNaN(d) ? { date: null, time: null } : dayAndTime(d);
}

/** What Canvas said when it refused, so the message can carry it. */
function canvasSaid(body) {
  if (!body || typeof body !== 'object') return null;
  const e = Array.isArray(body.errors) ? body.errors[0]?.message : typeof body.errors === 'string' ? body.errors : body.errors?.message;
  return String(e || body.message || body.error || '').trim().slice(0, 140) || null;
}

/** One API call through the Worker; a refusal becomes an error that says why, carrying the status. */
async function call(m, path) {
  const r = await viaWorker('/api/canvas/api', { base: m.base, path, token: m.token });
  if (r.status < 400) return r;
  const host = m.base.replace(/^https:\/\//, '');
  const said = canvasSaid(r.body);
  let msg;
  if (r.body === null) {
    msg = `${host} answered ${r.status} with a web page, not Canvas data. Check it’s the address your Canvas dashboard opens on; if it is, your school may block outside apps, and the feed link still works`;
  } else if (r.status === 401) {
    msg = 'Canvas didn’t accept that token. Check it was made on this Canvas and hasn’t expired';
  } else msg = `Canvas answered ${r.status}${said ? `: “${said}”` : ''}`;
  throw Object.assign(new Error(msg), { status: r.status });
}

async function pages(m, path, max = 6) {
  const out = [];
  for (let page = 0; path && page < max; page++) {
    const r = await call(m, path);
    if (Array.isArray(r.body)) out.push(...r.body);
    path = r.next;
  }
  return out;
}

const isDone = (sub) => !!(sub && (sub.submitted || sub.graded || sub.excused || sub.submitted_at || ['submitted', 'graded', 'pending_review'].includes(sub.workflow_state)));

/* The planner is one call for everything, but some schools switch it off (a 403 or 404). Then each course's
   assignments are read instead: slower, same result. Which worked is remembered, so a refusal costs one call once. */
async function fromPlanner(m) {
  const items = await pages(m, `/api/v1/planner/items?start_date=${addDays(today(), -1)}&end_date=${addDays(today(), 120)}&per_page=100`);
  return items.filter((it) => ['assignment', 'quiz', 'discussion_topic'].includes(it.plannable_type)).map((it) => {
    const p = it.plannable || {};
    const { date, time } = whenIso(p.due_at || it.plannable_date);
    const assignmentId = p.assignment_id || (it.plannable_type === 'assignment' ? it.plannable_id : null);
    return {
      key: `canvas:${assignmentId || it.plannable_id}`,                    // the id the feed uses, so the two agree
      title: p.title || 'Assignment', course: it.context_name || 'Canvas', due: date, time,
      link: it.html_url ? new URL(it.html_url, m.base).toString() : null, done: isDone(it.submissions),
      courseId: it.course_id || null, assignmentId,                     // for the description, which the planner leaves out
    };
  });
}

async function fromCourses(m) {
  const courses = (await pages(m, '/api/v1/users/self/courses?enrollment_state=active&per_page=100', 3))
    .filter((c) => c && c.id && !c.access_restricted_by_date).slice(0, 25);
  const out = [];
  for (let i = 0; i < courses.length; i += 4) {                          // a few at a time, not one burst
    const batch = await Promise.all(courses.slice(i, i + 4).map((c) =>
      pages(m, `/api/v1/courses/${c.id}/assignments?include[]=submission&bucket=future&order_by=due_at&per_page=100`, 3)
        .then((list) => list.map((a) => ({ a, c })))
        .catch((e) => (e.status === 403 || e.status === 404 ? [] : Promise.reject(e)))));   // one closed course isn't fatal
    for (const { a, c } of batch.flat()) {
      const { date, time } = whenIso(a.due_at);
      out.push({
        key: `canvas:${a.id}`, title: a.name || 'Assignment', course: c.name || c.course_code || 'Canvas', due: date, time,
        link: a.html_url || null, done: isDone(a.submission), description: plain(a.description, true),
      });
    }
  }
  return out;
}

/* The planner gives no description, so each assignment about to be offered for the first time is looked up once.
   Only those: what is already queued, skipped or accepted has had its chance. A failed lookup just goes without. */
async function describeNew(m, items) {
  const T = today();
  const known = new Set([...state.incoming.items.map((x) => x.key), ...state.incoming.skipped, ...state.tasks.map((t) => t.canvas?.key).filter(Boolean)]);
  const want = items.filter((it) => it.description === undefined && it.courseId && it.assignmentId && !it.done && it.due >= T && !known.has(it.key)).slice(0, 40);
  for (let i = 0; i < want.length; i += 4) {
    await Promise.all(want.slice(i, i + 4).map(async (it) => {
      try { it.description = plain((await call(m, `/api/v1/courses/${it.courseId}/assignments/${it.assignmentId}`)).body?.description, true); }
      catch { /* offered without one */ }
    }));
  }
  return items;
}

async function fromToken(m) {
  if (m.planner !== false) {
    try { return await describeNew(m, await fromPlanner(m)); }
    catch (e) {
      if (e.status !== 403 && e.status !== 404) throw e;
      try { const items = await fromCourses(m); writeMeta({ ...readMeta(), planner: false }); return items; }
      catch (e2) { throw e2.status === 401 || e2.status === undefined ? e2 : e; }   // say what the first refusal said
    }
  }
  return fromCourses(m);
}

/* ---------------- a pass ---------------- */
export async function syncCanvas({ manual = false } = {}) {
  const m = readMeta();
  if (!m.feed && !m.token) return;
  if (!sync.user) return;
  setStatus('syncing');
  try {
    const items = m.token && m.base ? await fromToken(m) : parseFeed((await viaWorker('/api/canvas/feed', { url: m.feed })).text);
    const T = today();
    let moved = 0, finished = 0;
    for (const it of items) {
      const t = state.tasks.find((x) => x.canvas?.key === it.key);
      if (!t) continue;
      const link = t.canvas;
      if (it.due && it.due !== link.due) {
        if ((t.due?.date || null) === link.due) { t.due = { ...(t.due || {}), date: it.due }; moved++; }   // not if the user moved it
        link.due = it.due;
      }
      if (it.done && !t.completed && !link.closed) { link.closed = true; toggleTask(t.id); finished++; }
    }
    // only what is still ahead and not handed in is worth offering
    const added = addIncoming(items.filter((it) => !it.done && it.due && it.due >= T).map((it) => ({ source: 'canvas', ...it })));
    if (moved || finished) { save(); emit(); }
    writeMeta({ ...readMeta(), lastAt: Date.now() });
    canvas.lastAt = Date.now(); canvas.last = items.length;
    setStatus('idle');
    if (added && !manual) toast(`Canvas: ${added} new assignment${added > 1 ? 's' : ''} in Incoming`);
    if (finished) toast(`Canvas: ${finished} submitted assignment${finished > 1 ? 's' : ''} ticked off`);
    return { added, moved, finished, total: items.length };
  } catch (e) {
    setStatus('error', e.message || String(e));
    throw e;
  }
}

/** Connect with a feed link, or a Canvas address and token. A first pass checks it works before it is kept. */
export async function connectCanvas({ feed = '', base = '', token = '' }) {
  const prev = readMeta();
  const next = { ...prev };
  if (feed) next.feed = feed.trim();
  if (base && token) {
    // only the address matters, whatever page of Canvas it was copied from
    try { next.base = new URL(base.trim()).origin; } catch { next.base = base.trim(); }
    next.token = token.trim(); delete next.planner;
  }
  writeMeta(next);
  try { const r = await syncCanvas({ manual: true }); count('conn_canvas'); return r; }
  catch (e) { count('conn_canvas_fail'); writeMeta(prev); setStatus(prev.feed || prev.token ? 'idle' : 'off'); throw e; }
}

export function disconnectCanvas() {
  try { localStorage.removeItem(META); } catch { /* private mode */ }
  dropIncoming('canvas');
  canvas.lastAt = null;
  setStatus('off');
}

export function startCanvas() {
  const m = readMeta();
  if (!m.feed && !m.token) return;
  canvas.lastAt = m.lastAt || null;
  setStatus('idle');
  const due = () => Date.now() - (readMeta().lastAt || 0) > EVERY;
  const run = () => { if (!document.hidden && due()) syncCanvas().catch(() => {}); };
  // wait for the account copy to land, so a second device sees what the first already accepted or skipped
  const wait = setInterval(() => { if (sync.ready) { clearInterval(wait); run(); } }, 500);
  setInterval(run, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', run);
}
