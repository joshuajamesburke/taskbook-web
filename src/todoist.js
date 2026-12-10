/* ---------------------------------------------------------------
   todoist.js — a two-way mirror of chosen projects with Todoist.
   Each pass pulls Todoist's changes since the last sync token, then
   diffs every mirrored task against a fingerprint of what Todoist last
   received and sends only the difference, batched through the v1 Sync
   endpoint. (It began one-way; edits made on a phone in Todoist were
   then overwritten, which is why it pulls first.)
   --------------------------------------------------------------- */
import { count } from './metrics.js';
import { ymd, pad } from './util.js';
import {
  state, save, emit, onSave, getTask, getProject, getSection, ancestorsOf,
  addTask, deleteTask, addSection, deleteSection, addLabel, snapshot, logActivity, karmaFor,
} from './store.js';
import { parseRecurrence } from './recur.js';
import { confirmDialog, toast, toastUndo } from './ui/shell.js';
import { sync } from './sync.js';

const ENDPOINT = 'https://api.todoist.com/api/v1/sync';
const META = 'taskbook.todoist';   // { token, user, inboxId, known } — this browser only, never uploaded
const DELAY = 2000;                // after a save, so a burst of edits is one request
const MAX_COMMANDS = 100;          // the API's per-request ceiling
const BULK_DELETE = 3;             // deleting more than this in one pass asks first

const COLOR = {
  tomato: 'red', orange: 'orange', amber: 'yellow', lime: 'lime_green', green: 'green', teal: 'teal', sky: 'sky_blue',
  blue: 'blue', indigo: 'grape', violet: 'violet', pink: 'magenta', rose: 'salmon', mocha: 'taupe', charcoal: 'charcoal',
};

/** status: 'off' | 'idle' | 'syncing' | 'error' */
export const todoist = { status: 'off', user: null, lastAt: null, error: null };

const listeners = new Set();
export const onTodoistChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
function setStatus(s, error = null) {
  if (s === 'error' && todoist.status !== 'error') toast(`Todoist: ${error}`);
  todoist.status = s;
  todoist.error = error;
  listeners.forEach((f) => f());
}

const readMeta = () => { try { return JSON.parse(localStorage.getItem(META)) || {}; } catch { return {}; } };
const writeMeta = (m) => { try { localStorage.setItem(META, JSON.stringify(m)); } catch { /* private mode */ } };

/* ---------------- api ---------------- */
async function call(token, body) {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(Object.entries(body).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) throw new Error('the API token was rejected');
  if (!res.ok) throw new Error(data.error || `request failed (HTTP ${res.status})`);
  return data;
}
const readResources = (token, types) => call(token, { sync_token: '*', resource_types: types });

/* ---------------- mapping ---------------- */
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));

function hash(v) {
  const s = JSON.stringify(v);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

function dueOf(d) {
  if (d?.recurring) {
    const phrase = /^(every|each)\b/i.test(d.recurring) ? d.recurring : `every ${d.recurring}`;
    return { string: phrase + (d.time ? ` at ${d.time}` : ''), lang: 'en' };
  }
  if (!d?.date) return null;
  return { date: d.time ? `${d.date}T${d.time}:00` : d.date };   // floating time, as Todoist's own apps create
}

function fieldsOf(t) {
  return {
    content: t.content || '(untitled)',
    description: t.description || '',
    priority: 5 - (t.priority || 4),                 // Taskbook p1 is Todoist's 4
    labels: t.labels || [],
    due: dueOf(t.due),
    deadline: t.deadline ? { date: t.deadline } : null,
    // Todoist only shows a duration on a task with a time, so an untimed one would be invisible there
    duration: t.duration && t.due?.time ? { amount: t.duration, unit: 'minute' } : null,
  };
}

const isNotFound = (err) => /NOT_FOUND/i.test(err?.error_tag || '') || /not found/i.test(err?.error || '');

/** Where a task sits, in the form both directions compare. */
const locOf = (t, parentLinked) => `${t.projectId}|${parentLinked ? 'p:' + t.parentId : t.sectionId ? 's:' + t.sectionId : ''}`;
const parentLinkOf = (t) => {
  const p = t.parentId ? getTask(t.parentId) : null;
  return !!(p && p.projectId === t.projectId && p.todoist?.id);
};

/* ---------------- mapping back ---------------- */
function dueFromItem(d) {
  if (!d?.date) return null;
  let date = d.date, time = null;
  if (date.length > 10) {
    if (date.endsWith('Z')) { const local = new Date(date); date = ymd(local); time = `${pad(local.getHours())}:${pad(local.getMinutes())}`; }
    else { time = date.slice(11, 16); date = date.slice(0, 10); }
  }
  const out = { date };
  if (time) out.time = time;
  if (d.is_recurring && d.string) {
    // Taskbook keeps the time separately, so "every friday at 09:00" becomes "every friday" + 09:00
    out.recurring = time ? d.string.replace(/\s+at\s+\d{1,2}(:\d{2})?\s*(am|pm)?$/i, '') : d.string;
    const rule = parseRecurrence(out.recurring);
    if (rule) out.rule = rule;
  }
  return out;
}

const minutesOf = (d) => (d ? (d.unit === 'day' ? d.amount * 1440 : d.amount) : null);

/** The same shape fieldsOf() produces, built from a Todoist item, so the two can be compared. */
function fieldsFromItem(it) {
  const due = dueFromItem(it.due);
  return {
    content: it.content || '',
    description: it.description || '',
    priority: it.priority || 1,
    labels: it.labels || [],
    due: dueOf(due),
    deadline: it.deadline?.date ? { date: it.deadline.date } : null,
    duration: it.duration && due?.time ? { amount: minutesOf(it.duration), unit: 'minute' } : null,
  };
}

function applyFields(t, it) {
  t.content = it.content ?? t.content;
  t.description = it.description || '';
  t.priority = 5 - (it.priority || 1);
  t.labels = [...(it.labels || [])];
  t.labels.forEach((name) => addLabel(name));
  t.due = dueFromItem(it.due);
  t.deadline = it.deadline?.date || null;
  t.duration = minutesOf(it.duration) ?? t.duration;   // Todoist drops durations on untimed tasks; keep ours rather than wiping it
}

/* ---------------- one pass ---------------- */
async function pushChanges(meta) {
  const scope = new Set(state.settings.todoistProjects || []);
  const ops = [];                  // { type, args, temp?, ok?(id), fail?(err) }
  const temps = new Map();         // Taskbook id → temp id for anything created in this pass
  const ref = (obj) => obj?.todoist?.id || temps.get(obj?.id) || null;
  const newTemp = (id) => { const t = crypto.randomUUID(); temps.set(id, t); return t; };
  let linked = false;              // links made without a command still need saving
  let remote = null;
  const lookup = async () => (remote ||= await readResources(meta.token, ['projects', 'sections']));

  /* projects, parents first */
  const depth = (p) => { let n = 0; while (p?.parentId) { p = getProject(p.parentId); n++; } return n; };
  const projects = [...scope].map(getProject).filter(Boolean).sort((a, b) => depth(a) - depth(b));
  for (const p of projects) {
    if (p.inbox) {
      if (p.todoist?.id !== meta.inboxId) { p.todoist = { id: meta.inboxId, name: p.name }; linked = true; }
      continue;
    }
    if (p.todoist?.id) {
      if (p.todoist.name !== p.name) ops.push({ type: 'project_update', args: { id: p.todoist.id, name: p.name }, ok: () => { p.todoist.name = p.name; } });
      continue;
    }
    const parent = p.parentId && scope.has(p.parentId) ? getProject(p.parentId) : null;
    // Adopt a same-named Todoist project instead of creating a duplicate beside it.
    if (!parent || parent.todoist?.id) {
      const match = ((await lookup()).projects || []).find((r) => !r.is_deleted && !r.is_archived && !r.inbox_project
        && r.name === p.name && (r.parent_id || null) === (parent?.todoist?.id || null));
      if (match) { p.todoist = { id: match.id, name: p.name }; linked = true; continue; }
    }
    ops.push({
      type: 'project_add', temp: newTemp(p.id),
      args: clean({ name: p.name, parent_id: parent ? ref(parent) : null, color: COLOR[p.color] }),
      ok: (id) => { p.todoist = { id, name: p.name }; },
    });
  }

  /* sections */
  for (const s of state.sections.filter((x) => scope.has(x.projectId))) {
    const p = getProject(s.projectId);
    if (s.todoist?.id) {
      if (s.todoist.name !== s.name) ops.push({ type: 'section_update', args: { id: s.todoist.id, name: s.name }, ok: () => { s.todoist.name = s.name; } });
      continue;
    }
    if (p?.todoist?.id) {
      const match = ((await lookup()).sections || []).find((r) => !r.is_deleted && !r.is_archived && r.project_id === p.todoist.id && r.name === s.name);
      if (match) { s.todoist = { id: match.id, name: s.name }; linked = true; continue; }
    }
    ops.push({ type: 'section_add', temp: newTemp(s.id), args: { name: s.name, project_id: ref(p) }, ok: (id) => { s.todoist = { id, name: s.name }; } });
  }

  /* tasks, parents first so a subtask can point at its parent's temp id */
  const tasks = state.tasks.filter((t) => scope.has(t.projectId) && !t.todoist?.gone)
    .map((t) => [t, ancestorsOf(t.id).length]).sort((a, b) => a[1] - b[1]).map(([t]) => t);
  const closing = new Set();
  // A recurring task never stays completed here — it jumps to its next date — so the activity log is the only record.
  const lastDone = (t) => state.activity.reduce((m, a) => (a.type === 'complete' && a.taskId === t.id && a.at > m ? a.at : m), 0);

  for (const t of tasks) {
    const f = fieldsOf(t), h = hash(f), hd = hash(f.due);
    const parent = t.parentId ? getTask(t.parentId) : null;
    const parentRef = parent && parent.projectId === t.projectId ? ref(parent) : null;
    const section = !parentRef && t.sectionId ? getSection(t.sectionId) : null;
    const where = parentRef ? { parent_id: parentRef } : section ? { section_id: ref(section) } : { project_id: ref(getProject(t.projectId)) };
    const loc = locOf(t, !!parentRef);
    const link = t.todoist;

    if (!link?.id) {
      if (t.completed || link?.failed === h) continue;   // a rejected add waits for the task to change
      ops.push({
        type: 'item_add', temp: newTemp(t.id),
        args: clean({ ...f, project_id: ref(getProject(t.projectId)), ...where }),
        ok: (id) => { t.todoist = { id, h, hd, loc, done: false, at: lastDone(t) }; },
        fail: () => { t.todoist = { failed: h }; },
      });
      continue;
    }

    // Deleted in Todoist: stop tracking. Anything else rejected: accept it so the same command isn't retried forever.
    const fail = (err) => { if (isNotFound(err)) t.todoist = { gone: true }; else Object.assign(link, { h, hd, loc, done: t.completed, at: lastDone(t) }); };

    if (link.loc !== loc) ops.push({ type: 'item_move', args: { id: link.id, ...where }, ok: () => { link.loc = loc; }, fail });

    // Resending an unchanged due would make Todoist re-parse a recurrence and could reset its next date.
    if (link.h !== h) ops.push({ type: 'item_update', args: { id: link.id, ...f, due: link.hd === hd ? undefined : f.due }, ok: () => { Object.assign(link, { h, hd }); }, fail });

    if (t.due?.recurring) {
      // Taskbook already moved to the next date; closing in Todoist moves its copy the same way.
      const done = lastDone(t);
      if (done > (link.at || 0)) ops.push({ type: 'item_close', args: { id: link.id }, ok: () => { link.at = done; }, fail });
    } else if (t.completed !== !!link.done) {
      if (!t.completed) ops.push({ type: 'item_uncomplete', args: { id: link.id }, ok: () => { link.done = false; }, fail });
      else {
        closing.add(t.id);
        // Todoist closes subtasks along with their parent.
        if (parent && closing.has(parent.id)) { link.done = true; linked = true; }
        else ops.push({ type: 'item_close', args: { id: link.id }, ok: () => { link.done = true; }, fail });
      }
    }
  }

  /* deletions: tasks Todoist has that no longer exist here */
  const known = meta.known || {};
  const missing = Object.entries(known).filter(([id, k]) => !getTask(id) && scope.has(k.project));
  const missingIds = new Set(missing.map(([id]) => id));
  let doomed = missing.filter(([, k]) => !missingIds.has(k.parent));   // Todoist deletes subtasks with their parent
  if (doomed.length > BULK_DELETE) {
    const ok = await confirmDialog({
      title: `Delete ${doomed.length} tasks from Todoist?`,
      message: `${doomed.length} tasks that were sent to Todoist are no longer in Taskbook — deleted here, or replaced by an import or your account copy. Cancel keeps them in Todoist.`,
      confirmLabel: 'Delete from Todoist', danger: true,
    });
    if (!ok) doomed = [];
  }
  const pendingDeletes = new Map(doomed);
  for (const [id, k] of doomed) {
    const settle = () => pendingDeletes.delete(id);
    ops.push({ type: 'item_delete', args: { id: k.id }, ok: settle, fail: settle });
  }

  /* send */
  const rejected = [];
  const realIds = new Map();
  const resolve = (v) => (typeof v === 'string' && realIds.has(v) ? realIds.get(v) : v);
  try {
    for (let i = 0; i < ops.length; i += MAX_COMMANDS) {
      const chunk = ops.slice(i, i + MAX_COMMANDS).map((op) => ({
        op,
        cmd: clean({ type: op.type, uuid: crypto.randomUUID(), temp_id: op.temp, args: Object.fromEntries(Object.entries(op.args).map(([k, v]) => [k, resolve(v)])) }),
      }));
      const res = await call(meta.token, { commands: chunk.map((c) => c.cmd) });
      for (const [temp, id] of Object.entries(res.temp_id_mapping || {})) realIds.set(temp, id);
      for (const { op, cmd } of chunk) {
        const st = res.sync_status?.[cmd.uuid];
        if (st === 'ok') op.ok?.(op.temp ? realIds.get(op.temp) : undefined);
        else { rejected.push(st?.error || 'unknown error'); op.fail?.(st); }
      }
    }
  } finally {
    // Persist whatever landed, even if a later request failed, so nothing is created twice.
    if (ops.length || linked) {
      const next = Object.fromEntries(pendingDeletes);
      for (const t of state.tasks) if (t.todoist?.id) next[t.id] = { id: t.todoist.id, project: t.projectId, parent: t.parentId || null };
      writeMeta({ ...readMeta(), known: next });
      writing = true;
      try { save(); } finally { writing = false; }
    }
  }
  return rejected;
}

/* ---------------- the other direction ---------------- */
/**
 * Ask Todoist what changed since the last pass and apply it here.
 * Rules: a Taskbook edit that hasn't been sent yet wins; anything Todoist
 * reports that matches our fingerprint is our own change coming back.
 */
async function pullChanges(meta) {
  const res = await call(meta.token, { sync_token: meta.syncToken || '*', resource_types: ['items', 'sections', 'projects'] });
  writeMeta({ ...readMeta(), syncToken: res.sync_token });

  const scope = new Set(state.settings.todoistProjects || []);
  const taskById = new Map(state.tasks.filter((t) => t.todoist?.id).map((t) => [t.todoist.id, t]));
  const projById = new Map(state.projects.filter((p) => p.todoist?.id).map((p) => [p.todoist.id, p]));
  const secById = new Map(state.sections.filter((s) => s.todoist?.id).map((s) => [s.todoist.id, s]));
  const since = meta.since ? Date.parse(meta.since) : Date.now();
  const removed = [];
  let changed = false, created = 0, updated = 0;

  for (const rp of res.projects || []) {
    const p = projById.get(rp.id);
    if (!p) continue;
    if (rp.is_deleted) { delete p.todoist; changed = true; }          // the project stays here, just untracked
    else if (rp.name !== p.name) { p.name = rp.name; p.todoist.name = rp.name; changed = true; }
  }

  for (const rs of res.sections || []) {
    const s = secById.get(rs.id);
    if (rs.is_deleted) { if (s) { deleteSection(s.id); changed = true; } continue; }
    if (s) { if (rs.name !== s.name) { s.name = rs.name; s.todoist.name = rs.name; changed = true; } continue; }
    const p = projById.get(rs.project_id);
    if (p && scope.has(p.id)) {
      const ns = addSection(p.id, rs.name);
      ns.todoist = { id: rs.id, name: rs.name };
      secById.set(rs.id, ns);
      changed = true;
    }
  }

  for (const it of res.items || []) {
    let t = taskById.get(it.id);
    if (it.is_deleted) { if (t) removed.push(t); continue; }

    const project = projById.get(it.project_id);
    if (!t) {
      // Tasks that predate the mirror are left alone; only ones added to a mirrored project since then come over.
      if (!project || !scope.has(project.id) || it.checked) continue;
      if (Date.parse(it.added_at || 0) < since) continue;
      const parent = it.parent_id ? taskById.get(it.parent_id) : null;
      const section = it.section_id ? secById.get(it.section_id) : null;
      t = addTask({
        projectId: project.id,
        parentId: parent && parent.projectId === project.id ? parent.id : null,
        sectionId: section?.projectId === project.id ? section.id : null,
      }, { silent: true });
      applyFields(t, it);
      taskById.set(it.id, t);
      created++;
      changed = true;
    } else {
      if (!project || !scope.has(project.id)) { delete t.todoist; changed = true; continue; }   // moved somewhere we don't mirror

      const link = t.todoist;
      // An edit of ours Todoist hasn't received yet wins — leave everything alone and let the push below send it.
      if (hash(fieldsOf(t)) !== link.h) continue;
      const remote = fieldsFromItem(it);

      // A recurring task completed in Todoist arrives as a jump to its next date, not as a completion.
      const advanced = t.due?.recurring && it.due?.is_recurring && it.due.date?.slice(0, 10) > (t.due.date || '');
      if (advanced) {
        logActivity('complete', `Completed “${t.content}” in Todoist`, { taskId: t.id, karma: karmaFor(t) });
        link.at = state.activity[state.activity.length - 1].at;      // already handled, so don't close it again
        changed = true;
      }
      if (hash(remote) !== link.h) { applyFields(t, it); updated++; changed = true; }
      else if (advanced) { t.due = { ...t.due, date: it.due.date.slice(0, 10) }; }

      if (!t.due?.recurring && !!it.checked !== !!t.completed) {
        t.completed = !!it.checked;
        t.completedAt = it.checked ? Date.parse(it.completed_at || Date.now()) : null;
        if (it.checked) logActivity('complete', `Completed “${t.content}” in Todoist`, { taskId: t.id, karma: karmaFor(t) });
        link.done = !!it.checked;
        changed = true;
      }

      const parent = it.parent_id ? taskById.get(it.parent_id) : null;
      const section = it.section_id ? secById.get(it.section_id) : null;
      const want = {
        projectId: project.id,
        parentId: parent && parent.projectId === project.id ? parent.id : null,
        sectionId: !parent && section?.projectId === project.id ? section.id : null,
      };
      if (t.projectId !== want.projectId || (t.parentId || null) !== want.parentId || (t.sectionId || null) !== want.sectionId) {
        Object.assign(t, want);
        changed = true;
      }
    }
    // Record what we now believe Todoist holds, so this doesn't bounce straight back.
    const f = fieldsOf(t);
    Object.assign(t.todoist ||= {}, { id: it.id, h: hash(f), hd: hash(f.due), loc: locOf(t, parentLinkOf(t)), done: !!it.checked });
    t.todoist.at ??= 0;
  }

  /* A task that came from Todoist is known there from now on, so deleting it here deletes it there. Only a push with
     something to send rewrote this list, so one deleted before anything else changed stayed in Todoist for good. */
  if (created) {
    const m = readMeta();
    m.known = { ...(m.known || {}) };
    for (const t of state.tasks) if (t.todoist?.id && !m.known[t.id]) m.known[t.id] = { id: t.todoist.id, project: t.projectId, parent: t.parentId || null };
    writeMeta(m);
  }

  if (removed.length) {
    snapshot('Todoist deletions');
    const ok = removed.length <= BULK_DELETE || await confirmDialog({
      title: `Delete ${removed.length} tasks here too?`,
      message: `${removed.length} tasks were deleted in Todoist. Cancel keeps them in Taskbook and stops syncing them.`,
      confirmLabel: 'Delete here', danger: true,
    });
    if (ok) {
      const m = readMeta();
      removed.forEach((t) => { deleteTask(t.id); delete m.known?.[t.id]; });   // Todoist already dropped them; don't delete them again
      writeMeta(m);
      toastUndo(`${removed.length} task${removed.length > 1 ? 's' : ''} deleted in Todoist`);
    } else {
      removed.forEach((t) => { delete t.todoist; });
    }
    changed = true;
  }

  if (changed) { writing = true; try { save(); } finally { writing = false; } emit(); }
  if (created || updated) toast(`Todoist: ${[created && `${created} new`, updated && `${updated} updated`].filter(Boolean).join(', ')}`);
}

/* ---------------- scheduling ---------------- */
let timer = null, busy = false, again = false, writing = false;

function schedule(ms = DELAY) {
  if (writing || !readMeta().token || !(state.settings.todoistProjects || []).length) return;
  clearTimeout(timer);
  timer = setTimeout(flushTodoist, ms);
}

export async function flushTodoist() {
  clearTimeout(timer); timer = null;
  const meta = readMeta();
  if (!meta.token) return;
  if (busy) { again = true; return; }
  // Let the account copy arrive first, so links made on another device are known before anything is created.
  if (!sync.ready || sync.status === 'syncing') { schedule(); return; }
  busy = true; again = false;
  setStatus('syncing');
  try {
    // Pull first: Todoist's changes land before ours go out, so a push never overwrites something unseen.
    try { await pullChanges(meta); }
    catch (e) { if (/token was rejected/.test(e.message)) throw e; console.warn('todoist pull failed', e); }
    const rejected = await pushChanges(readMeta());
    todoist.lastAt = Date.now();
    if (rejected.length) toast(`Todoist rejected ${rejected.length} change${rejected.length > 1 ? 's' : ''}: ${rejected[0]}`);
    setStatus('idle', rejected.length ? `${rejected.length} change${rejected.length > 1 ? 's' : ''} rejected: ${rejected[0]}` : null);
  } catch (e) {
    setStatus('error', e.message || String(e));
  } finally {
    busy = false;
    if (again) schedule();
  }
}

/* ---------------- public ---------------- */
export async function connectTodoist(token) {
  let res;
  try {
    res = await readResources(token, ['user']);
    if (!res.user?.id) throw new Error('Todoist did not return an account for that token');
  } catch (e) { count('conn_todoist_fail'); throw e; }
  const user = res.user;
  count('conn_todoist');
  // Links from a different Todoist account point at tasks this one can't see.
  if (state.settings.todoistUser && state.settings.todoistUser !== user.id) {
    for (const x of [...state.tasks, ...state.projects, ...state.sections]) delete x.todoist;
  }
  state.settings.todoistUser = user.id;
  const profile = { id: user.id, name: user.full_name, email: user.email };
  // since: the mirror's starting line — Todoist tasks older than this are left where they are
  writeMeta({ token, user: profile, inboxId: user.inbox_project_id, known: {}, syncToken: res.sync_token, since: new Date().toISOString() });
  todoist.user = profile;
  setStatus('idle');
  save();
}

export function disconnectTodoist() {
  clearTimeout(timer); timer = null;
  try { localStorage.removeItem(META); } catch { /* private mode */ }
  todoist.user = null; todoist.lastAt = null;
  setStatus('off');   // links on tasks stay, so reconnecting the same account carries on without duplicates
}

export function setTodoistProject(projectId, on) {
  const cur = new Set(state.settings.todoistProjects || []);
  if (on) cur.add(projectId); else cur.delete(projectId);
  state.settings.todoistProjects = [...cur];
  save();
}

export function startTodoist() {
  onSave(() => schedule());
  window.addEventListener('online', () => schedule(0));
  // Check Todoist while the app is open and on returning to the tab; anything missed arrives on the next open.
  const poll = () => { if (document.visibilityState === 'visible') schedule(0); };
  document.addEventListener('visibilitychange', poll);
  setInterval(poll, 30000);
  const meta = readMeta();
  if (!meta.token) return;
  todoist.user = meta.user;
  todoist.status = 'idle';
  schedule(3000);   // catch up on edits made while offline or closed
}
