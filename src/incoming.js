/* ---------------------------------------------------------------
   incoming.js — work found elsewhere, waiting for a yes.

   Canvas assignments and tasks Assist finds in emails don't become
   tasks on their own: they queue here (state.incoming, synced) until
   the user accepts or skips them. A key per item (the Canvas assignment
   id, the email and title) keeps the same thing from being offered
   twice, and a skip is remembered so it never comes back unless the
   user restores it (the latest skips keep their details for that).
   Accepting makes the task, linked back to where it came from.
   --------------------------------------------------------------- */
import { uid } from './util.js';
import { state, save, emit, addTask, addProject, addLabel, snapshot, projectNamed } from './store.js';
import { count } from './metrics.js';

const MAX_SKIPPED = 600;           // skipped keys, so nothing comes back; a few semesters of assignments, small in the synced blob
const MAX_SKIPPED_ITEMS = 60;      // skips that keep their details, so they can be listed and restored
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
    // refreshed with what's new, but a lookup that didn't happen this time doesn't wipe one that did
    if (queued) { for (const [k, v] of Object.entries(it)) if (v !== undefined && k !== 'id' && k !== 'at') queued[k] = v; continue; }
    inc.items.push({ ...it, id: uid('in'), at: Date.now() });
    added++;
  }
  save(); emit();
  return added;
}

/** Drop everything queued from one source, as when it is disconnected. */
export function dropIncoming(source) {
  state.incoming.items = state.incoming.items.filter((x) => x.source !== source);
  state.incoming.skippedItems = state.incoming.skippedItems.filter((x) => x.source !== source);
  save(); emit();
}

function projectFor(course, created) {
  const name = String(course || '').trim();
  if (!name) return undefined;
  const hit = projectNamed(name);
  if (hit) return hit.id;
  const p = addProject({ name, color: COURSE_COLORS[state.projects.length % COURSE_COLORS.length] });
  created.push(p.id);
  return p.id;
}

/* Every task from one source carries its label, so @canvas or @email filters them. The label is made the first time;
   one the user already has (any case) is reused. */
export const SOURCE_LABEL = { canvas: ['canvas', 'tomato'], gmail: ['email', 'sky'] };
function sourceLabel(source) {
  const [name, color] = SOURCE_LABEL[source];
  const had = state.labels.find((l) => l.name.toLowerCase() === name);
  return had ? had.name : addLabel(name, color).name;
}

/* The link back lives on the task's source record, where the row and the detail panel show it as a link: a URL in the
   description is only text. The description is what the work is: the assignment's own, or where the email came from. */
function makeTask(it, created) {
  const due = it.due ? { date: it.due, ...(it.time ? { time: it.time } : {}) } : null;
  if (it.source === 'canvas') {
    return addTask({
      content: it.title, projectId: projectFor(it.course, created), due, duration: it.duration || null,
      description: it.description || '', labels: [sourceLabel('canvas')],
      canvas: { key: it.key, due: it.due || null, closed: false, link: it.link || null },
    }, { silent: true });
  }
  // found in an email by Assist, so its edits teach Assist like any task it made
  return addTask({
    content: it.title, due, duration: it.duration || null,
    description: `From ${it.from || 'an email'}: “${it.subject || ''}”`, labels: [sourceLabel('gmail')],
    gmail: { key: it.key, link: it.link || null }, aiMeta: { generated: true, at: Date.now() },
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
  count('in_accept', made.length);
  return { picked, made, projects };
}

/** Skip queued items for good. Returns them, for Undo. */
export function skipIncoming(ids) {
  const picked = state.incoming.items.filter((x) => ids.includes(x.id));
  if (!picked.length) return picked;
  const keys = new Set(picked.map((x) => x.key));
  state.incoming.skipped = [...keys, ...state.incoming.skipped.filter((k) => !keys.has(k))].slice(0, MAX_SKIPPED);
  state.incoming.skippedItems = [...picked.map((x) => ({ ...x, skippedAt: Date.now() })), ...state.incoming.skippedItems.filter((x) => !keys.has(x.key))].slice(0, MAX_SKIPPED_ITEMS);
  state.incoming.items = state.incoming.items.filter((x) => !picked.includes(x));
  save(); emit();
  count('in_skip', picked.length);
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
  state.incoming.skippedItems = state.incoming.skippedItems.filter((x) => !keys.has(x.key));
  const queued = new Set(state.incoming.items.map((x) => x.key));
  state.incoming.items.push(...picked.filter((x) => !queued.has(x.key) && !linkedTask(x.key)).map(({ skippedAt, ...x }) => x));
  save(); emit();
}

/** Put skipped items back in the queue, from the Skipped list. */
export function unskipIncoming(keys) {
  restoreIncoming(state.incoming.skippedItems.filter((x) => keys.includes(x.key)));
}

/** Skips old enough to have lost their details. */
export const bareSkips = () => {
  const kept = new Set(state.incoming.skippedItems.map((x) => x.key));
  return state.incoming.skipped.filter((k) => !kept.has(k));
};

/* Those can't be put back directly, only looked for again: Canvas re-offers an assignment still ahead on its next
   check, and an email is read again once its id leaves the seen list (gmail:<message id>:<title>). The caller checks. */
export function forgetBareSkips() {
  const bare = new Set(bareSkips());
  if (!bare.size) return 0;
  const mails = new Set([...bare].filter((k) => k.startsWith('gmail:')).map((k) => k.split(':')[1]));
  state.incoming.skipped = state.incoming.skipped.filter((k) => !bare.has(k));
  state.incoming.seen = state.incoming.seen.filter((id) => !mails.has(id));
  save(); emit();
  return bare.size;
}
