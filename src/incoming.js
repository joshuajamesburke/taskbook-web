/* ---------------------------------------------------------------
   incoming.js — work found elsewhere, waiting for a yes.

   Canvas assignments and tasks Assist finds in emails don't become
   tasks on their own: they queue here (state.incoming, synced) until
   the user accepts or skips them. A key per item (the Canvas assignment
   id, the email and title) keeps the same thing from being offered
   twice, and a skip is remembered so it never comes back. Accepting
   makes the task, linked back to where it came from.
   --------------------------------------------------------------- */
import { uid } from './util.js';
import { state, save, emit, addTask, addProject, snapshot } from './store.js';

const MAX_SKIPPED = 600;
const COURSE_COLORS = ['indigo', 'teal', 'tomato', 'amber', 'violet', 'green', 'sky', 'pink'];

const linkedTask = (key) => state.tasks.find((t) => t.canvas?.key === key || t.gmail?.key === key);

/** Queue new finds; what is already queued is refreshed, what was skipped or accepted is left alone. Returns how many are new. */
export function addIncoming(list) {
  const inc = state.incoming;
  let added = 0;
  for (const it of list) {
    if (!it?.key || !it.title) continue;
    if (inc.skipped.includes(it.key) || linkedTask(it.key)) continue;
    const queued = inc.items.find((x) => x.key === it.key);
    if (queued) { Object.assign(queued, it, { id: queued.id, at: queued.at }); continue; }
    inc.items.push({ ...it, id: uid('in'), at: Date.now() });
    added++;
  }
  save(); emit();
  return added;
}

/** Drop everything queued from one source, as when it is disconnected. */
export function dropIncoming(source) {
  state.incoming.items = state.incoming.items.filter((x) => x.source !== source);
  save(); emit();
}

function projectFor(course, created) {
  const name = String(course || '').trim();
  if (!name) return undefined;
  const hit = state.projects.find((p) => !p.archived && p.name.toLowerCase() === name.toLowerCase());
  if (hit) return hit.id;
  const p = addProject({ name, color: COURSE_COLORS[state.projects.length % COURSE_COLORS.length] });
  created.push(p.id);
  return p.id;
}

function makeTask(it, created) {
  const due = it.due ? { date: it.due, ...(it.time ? { time: it.time } : {}) } : null;
  if (it.source === 'canvas') {
    return addTask({
      content: it.title, projectId: projectFor(it.course, created), due, duration: it.duration || null,
      description: it.link ? `From Canvas: ${it.link}` : 'From Canvas',
      canvas: { key: it.key, due: it.due || null, closed: false },
    }, { silent: true });
  }
  // found in an email by Assist, so its edits teach Assist like any task it made
  return addTask({
    content: it.title, due, duration: it.duration || null,
    description: [`From ${it.from || 'an email'}: “${it.subject || ''}”`, it.link].filter(Boolean).join('\n'),
    gmail: { key: it.key }, aiMeta: { generated: true, at: Date.now() },
  }, { silent: true });
}

/** Accept some queued items (all of them by default) as tasks. Returns what Undo needs: the items, the tasks and any course projects made. */
export function acceptIncoming(ids = null) {
  const picked = state.incoming.items.filter((x) => !ids || ids.includes(x.id));
  if (!picked.length) return { picked, made: [], projects: [] };
  snapshot(picked.length > 1 ? 'accept incoming' : 'accept one incoming');
  const projects = [];
  // one already made (accepted on another device, or back after an undo) isn't made twice
  const made = picked.filter((it) => !linkedTask(it.key)).map((it) => makeTask(it, projects));
  state.incoming.items = state.incoming.items.filter((x) => !picked.includes(x));
  save(); emit();
  return { picked, made, projects };
}

/** Skip queued items for good. Returns them, for Undo. */
export function skipIncoming(ids) {
  const picked = state.incoming.items.filter((x) => ids.includes(x.id));
  if (!picked.length) return picked;
  state.incoming.skipped = [...picked.map((x) => x.key), ...state.incoming.skipped].slice(0, MAX_SKIPPED);
  state.incoming.items = state.incoming.items.filter((x) => !picked.includes(x));
  save(); emit();
  return picked;
}

/* Undo carries its own inverse, like a change card, so it still works after other changes have been made
   since: the tasks an accept made go (and a course project it made, if nothing else has been put in it),
   and the items go back in the queue, unskipped. */
export function restoreIncoming(picked, { made = [], projects = [] } = {}) {
  const gone = new Set(made.map((t) => t.id));
  state.tasks = state.tasks.filter((t) => !gone.has(t.id));
  for (const id of projects) if (!state.tasks.some((t) => t.projectId === id)) state.projects = state.projects.filter((p) => p.id !== id);
  const keys = new Set(picked.map((x) => x.key));
  state.incoming.skipped = state.incoming.skipped.filter((k) => !keys.has(k));
  const queued = new Set(state.incoming.items.map((x) => x.key));
  state.incoming.items.push(...picked.filter((x) => !queued.has(x.key)));
  save(); emit();
}
