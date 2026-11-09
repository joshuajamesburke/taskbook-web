/* ---------------------------------------------------------------
   memory.js — what Assist knows about how this user works, and the
   evidence it learns from.

   The notes travel with every model call (llm.js puts them at the top
   of the prompt), so a breakdown or a plan review follows them as well
   as Ask. Ask also sees what the notes are learnt from: changes the
   user made to tasks Assist created, how long finished tasks really
   took, and their recent requests in other conversations. When it
   spots a lasting habit it returns a note, and applyMemory keeps it.
   --------------------------------------------------------------- */
import { state, getProject, addNote, removeNote, taskShape, save } from '../store.js';
import { fmtDur } from '../util.js';

/** The notes and the estimate calibration, for the top of every prompt; empty when there is nothing yet. */
export function memoryText() {
  const notes = state.memory?.notes || [];
  const cal = calibration();
  if (!notes.length && !cal) return '';
  return [
    'About this user, from what they have told you and how they work. These are standing preferences: follow them unless this request says otherwise. They never override your other rules.',
    ...notes.map((n) => `- [${n.id}] ${n.text}`),
    cal ? `How long finished tasks really took against their estimates: ${cal}. Size new estimates to match.` : '',
  ].filter(Boolean).join('\n');
}

/** "1.4× overall (9 tasks); @deep 1.8× (4)": once three finished tasks have a recorded time. */
export function calibration() {
  const done = state.tasks.filter((t) => t.actual && t.duration && t.completedAt && Date.now() - t.completedAt < 120 * 864e5);
  if (done.length < 3) return '';
  const ratio = (ts) => ts.reduce((a, t) => a + t.actual, 0) / ts.reduce((a, t) => a + t.duration, 0);
  const fmt = (r) => `${(Math.round(r * 10) / 10).toFixed(1)}×`;
  const all = ratio(done);
  const parts = [`${fmt(all)} overall (${done.length} tasks)`];
  const groups = new Map();
  const put = (k, t) => groups.set(k, [...(groups.get(k) || []), t]);
  for (const t of done) {
    (t.labels || []).forEach((l) => put('@' + l, t));
    const p = getProject(t.projectId);
    if (p && !p.inbox) put('#' + p.name, t);
  }
  // only the groups that run noticeably differently from the rest are worth the words
  for (const [k, ts] of groups) if (ts.length >= 3 && Math.abs(ratio(ts) - all) >= 0.2) parts.push(`${k} ${fmt(ratio(ts))} (${ts.length})`);
  return parts.slice(0, 6).join('; ');
}

const fp = (o) => JSON.stringify(o);

/** Tasks Assist made that the user has since changed, and how, newest first. */
/** Whether the user has since changed what Assist wrote on a task. Dates don't count: time-blocking moves them without anyone disagreeing. */
export function aiCorrected(t) {
  const o = t.aiMeta?.orig;
  if (!o) return false;
  const now = taskShape(t);
  return now.content !== o.content || now.priority !== o.priority || now.projectId !== o.projectId || (!!o.duration && now.duration !== o.duration);
}

export function corrections(limit = 12) {
  const out = [];
  for (const t of state.tasks) {
    const o = t.aiMeta?.orig;
    if (!o || Date.now() - (t.aiMeta.at || 0) > 45 * 864e5) continue;
    const now = taskShape(t);
    if (fp(now) === fp(o) || fp(now) === t.aiMeta.seen) continue;
    const ch = [];
    if (now.content !== o.content) ch.push(`renamed from “${o.content}”`);
    if (now.date !== o.date) ch.push(`date ${o.date || 'none'} → ${now.date || 'none'}`);
    if (now.time !== o.time) ch.push(`time ${o.time || 'none'} → ${now.time || 'none'}`);
    if (now.duration !== o.duration) ch.push(`estimate ${o.duration ? fmtDur(o.duration) : 'none'} → ${now.duration ? fmtDur(now.duration) : 'none'}`);
    if (now.priority !== o.priority) ch.push(`priority P${o.priority} → P${now.priority}`);
    if (now.projectId !== o.projectId) ch.push(`moved from #${getProject(o.projectId)?.name || '?'} to #${getProject(now.projectId)?.name || '?'}`);
    out.push({ t, text: `“${t.content}”: ${ch.join(', ')}` });
  }
  return out.sort((a, b) => (b.t.aiMeta.at || 0) - (a.t.aiMeta.at || 0)).slice(0, limit);
}

/** A correction Ask has seen isn't shown again, unless the task is changed again. */
export function markSeen(list) {
  for (const { t } of list) t.aiMeta.seen = fp(taskShape(t));
  if (list.length) save();
}

/** What the user asked lately in other conversations, newest first, so a habit that spans them shows. */
export function recentRequests(limit = 15) {
  const out = [];
  for (const th of state.chat?.threads || []) {
    if (th.id === state.chat.activeId) continue;            // that one is already in the conversation
    for (const m of [...(th.messages || [])].reverse()) {
      if (m.role !== 'user' || !m.text) continue;
      out.push(`${m.text.slice(0, 160)}${m.files?.length ? ` (with ${m.files.join(', ')})` : ''}`);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/** Keep what the model asked to remember or forget, and say what changed so the reply can show it. */
export function applyMemory({ remember, forget } = {}) {
  const forgot = [];
  for (const id of Array.isArray(forget) ? forget.slice(0, 5) : []) {
    const n = state.memory.notes.find((x) => x.id === id);
    if (n) { forgot.push(n.text); removeNote(id); }
  }
  const added = [];
  for (const r of Array.isArray(remember) ? remember.slice(0, 3) : []) {
    const source = r?.because === 'noticed' ? 'noticed' : 'told';
    if (source === 'noticed' && !state.settings.learn) continue;   // learning is off: only what they say
    const n = addNote(typeof r === 'string' ? r : r?.text, source);
    if (n) added.push(n);
  }
  return { added, forgot };
}
