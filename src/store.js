/* ---------------------------------------------------------------
   store.js — single source of truth, localStorage persistence,
   undo stack, derived selectors.
   --------------------------------------------------------------- */
import { uid, today, ymd, addDays, dayDiff, parseYmd, sortBy, sum } from './util.js';
import { nextOccurrence } from './recur.js';

// The localStorage key for the whole saved blob. Versioned so a future incompatible shape can live beside it, though
// so far every change has been additive and handled in applyPersisted instead.
const KEY = 'taskbook.v1';

const DEFAULT_SETTINGS = {
  theme: 'light',           // 'light' | 'dark' | 'system'
  weekStart: 1,             // Monday; 0 is Sunday
  // Working hours, read by the scheduler and the brief. A common office day until the guided start asks.
  workStart: '09:00',
  workEnd: '17:30',
  workDays: [1, 2, 3, 4, 5],
  deepWorkCapMin: 240,      // about four hours of focused work a day, past which quality drops
  dailyCapMin: 390,         // a realistic day is less than the whole window; the guided start sets ¾ of it
  breakMin: 10,             // a buffer after each time block, so back-to-back blocks don't overrun
  lunch: { start: '12:30', len: 45 },
  dailyGoal: 5,             // Insights' targets
  weeklyGoal: 30,
  aiMode: 'shared',         // 'shared' (Taskbook's key) | 'local' | 'claude' | 'gemini'
  aiModeChosen: false,      // true once the user picks one, so the default can move without overriding them
  apiKey: '',               // the user's own Claude key; blanked by sync.js before every upload
  model: 'claude-opus-5-5',
  geminiKey: '',            // the user's own Gemini key; blanked the same way
  geminiModel: 'gemini-3.5-flash-lite',
  autoCritique: true,       // a quiet structural review once a session, speaking only for a problem that will cause a miss
  learn: true,              // Assist may note habits it notices, from corrections and follow-ups, in its memory
  askActuals: true,         // now and then, ask how long a finished task really took
  thinkMore: false,         // models reason longer, and a second call looks over any answer that changes tasks
  showCompleted: false,
  // TODO(smartSort): nothing reads this; smart ordering is the Sort menu's "Smart (urgency)". Stop writing it, but keep
  // it readable, since the Mac app keeps unknown fields. See docs/known-gaps.md #9.
  smartSort: true,
  onboarded: false,         // the guided start has been through (or skipped) on this account
  metrics: true,            // count which features get used (never what tasks say); off deletes what was recorded
  metricsSeen: false,       // they have been told, once, that this happens
  activeDays: 0,            // days Taskbook has been opened on, for the one-time recommend question (nps.js)
  lastActiveDay: null,
  npsAsked: false,          // answered, dismissed, or shown as often as it ever will be
  npsShown: 0,
  npsShownDay: null,
  remindBefore: 10,         // minutes before a timed task or a time block starts; null is off (a task's own `remind` wins)
  remindBlocks: true,       // time blocks get a reminder too, not only tasks with a set time
  remindDaily: '08:00',     // the morning summary of the day; '' is off

  todoistProjects: [],      // project ids mirrored to Todoist
  todoistUser: null,        // Todoist account the task links belong to
  gcalClientId: '',         // Google OAuth client ID — public by design, so it syncs
  gcalCalendarId: null,     // the "Taskbook" calendar, shared so a second device doesn't make another
  gcalBusy: true,           // plan time blocks around busy time in the primary calendar
  gcalTimedTasks: true,     // a task with a due time gets an event of its own
  gcalCalendars: [],        // which Google calendars to read; empty means the ones shown in Google
};

export const state = {
  tasks: [], projects: [], sections: [], labels: [], filters: [],
  activity: [], settings: { ...DEFAULT_SETTINGS },
  chat: { threads: [], activeId: null },   // Assist conversations; they ride along to the cloud
  memory: { notes: [], lastPrefAt: 0 },    // what Assist knows about how this user works; sent with every model call
  // Things found elsewhere (Canvas assignments, tasks in emails) waiting for the user to accept or skip. Synced,
  // so a second device neither shows them again nor re-imports what was skipped.
  incoming: { items: [], skipped: [], seen: [], skippedItems: [] },
  ui: {
    view: { type: 'today' },      // {type:'today'|'inbox'|'upcoming'|'project'|'label'|'filter'|'search'|'stats'|'completed'|'graph', id?, q?}
    selectedTask: null,
    sortBy: 'default', groupBy: 'default',
    layout: {},                    // per-project view override
    collapsed: {}, expanded: {},
    sidebarCollapsed: false,
    aiPanel: null,                 // {key, run?: {cmd, ctx}, prime?}: open, and what to run or write in on opening
    calRange: 'week', calAnchor: today(),
    multiSelect: new Set(),
  },
};

/* ---------------- pub/sub ---------------- */
const subs = new Set();
export const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };

/* Coalesce renders into one frame. A hidden tab stops servicing
   requestAnimationFrame, so a timer runs alongside it — otherwise the
   pending-frame flag would never clear and updates would stop for good. */
let frame = null, timer = null;
function run() {
  if (frame !== null) cancelAnimationFrame(frame);
  clearTimeout(timer);
  frame = timer = null;
  subs.forEach((f) => { try { f(); } catch (e) { console.error('render failed', e); } });
}
export function emit() {
  if (frame !== null || timer !== null) return;
  frame = requestAnimationFrame(run);
  timer = setTimeout(run, 60);
}
/** Render now instead of next frame. An animated change (motion.js flip) has
    to measure the new layout in the same task as the old one. */
export const flush = () => run();

/* ---------------- persistence ---------------- */
const saveHooks = new Set();
/** Runs on every save, ahead of the debounced write — sync.js queues its cloud upload here. */
export const onSave = (fn) => { saveHooks.add(fn); return () => saveHooks.delete(fn); };

/* ---------------- assistant conversations ----------------
   Threads live in the saved blob so a conversation survives a reload and
   follows the user to another device. They are capped because they share
   the sync payload with the tasks, and only what is needed to re-read a
   thread is kept: the rich output of a command is rebuilt live, never stored. */
const MAX_THREADS = 20, MAX_MESSAGES = 80;

export function activeThread() {
  const c = state.chat || (state.chat = { threads: [], activeId: null });
  return c.threads.find((t) => t.id === c.activeId) || null;
}
export function newThread() {
  const t = { id: uid('th'), title: '', at: Date.now(), messages: [] };
  state.chat.threads.unshift(t);
  state.chat.activeId = t.id;
  state.chat.threads.length = Math.min(state.chat.threads.length, MAX_THREADS);
  return t;
}
export function addMessage(m) {
  const t = activeThread() || newThread();
  t.messages.push(m);
  if (t.messages.length > MAX_MESSAGES) t.messages.splice(0, t.messages.length - MAX_MESSAGES);
  if (!t.title && m.role === 'user') t.title = String(m.text || '').slice(0, 60);
  t.at = Date.now();
  // keep the most recent conversation first in the history list
  state.chat.threads = [t, ...state.chat.threads.filter((x) => x !== t)];
  return m;
}
export function deleteThread(id) {
  state.chat.threads = state.chat.threads.filter((t) => t.id !== id);
  if (state.chat.activeId === id) state.chat.activeId = state.chat.threads[0]?.id || null;
  save(); emit();
}

/** Everything that survives a reload. */
export const persisted = () => ({
  chat: state.chat,
  memory: state.memory,
  incoming: state.incoming,
  tasks: state.tasks, projects: state.projects, sections: state.sections,
  labels: state.labels, filters: state.filters, activity: state.activity.slice(-400),
  settings: state.settings,
  ui: { collapsed: state.ui.collapsed, expanded: state.ui.expanded, layout: state.ui.layout, sidebarCollapsed: state.ui.sidebarCollapsed, sidebarWidth: state.ui.sidebarWidth },
});
export function applyPersisted(d) {
  Object.assign(state, {
    tasks: d.tasks || [], projects: d.projects || [], sections: d.sections || [],
    labels: d.labels || [], filters: d.filters || [], activity: d.activity || [],
    settings: { ...DEFAULT_SETTINGS, ...(d.settings || {}) },
    chat: d.chat && Array.isArray(d.chat.threads) ? d.chat : { threads: [], activeId: null },
    memory: d.memory && Array.isArray(d.memory.notes) ? d.memory : { notes: [], lastPrefAt: 0 },
    incoming: d.incoming && Array.isArray(d.incoming.items) ? { skipped: [], seen: [], skippedItems: [], ...d.incoming } : { items: [], skipped: [], seen: [], skippedItems: [] },
  });
  if (state.settings.aiMode === 'api') state.settings.aiMode = 'claude';   // the setting predates the Gemini option
  // Nobody who never touched the setting should be stuck on the old default.
  if (!state.settings.aiModeChosen && state.settings.aiMode === 'local') state.settings.aiMode = 'shared';
  if (/^gemini-2\.5/.test(state.settings.geminiModel || '')) state.settings.geminiModel = DEFAULT_SETTINGS.geminiModel;
  // Claude models that have been replaced map onto their successors
  const NEWER = { 'claude-opus-5': 'claude-opus-5-5', 'claude-sonnet-5': 'claude-sonnet-5-5', 'claude-haiku-4-5-20251001': 'claude-haiku-5-5' };
  if (NEWER[state.settings.model]) state.settings.model = NEWER[state.settings.model];
  // Tasks accepted from Canvas or email before their link moved out of the description: move it, and give them the
  // source label. Only once per task (link becomes defined), so a label the user removes stays removed.
  for (const t of state.tasks) {
    const src = t.canvas ? ['canvas', 'canvas', 'tomato', /^From Canvas(?::\s*(https?:\/\/\S+))?\s*$/m]
      : t.gmail ? ['gmail', 'email', 'sky', /\n?(https:\/\/mail\.google\.com\/\S+)\s*$/] : null;
    if (!src || t[src[0]].link !== undefined) continue;
    const [key, label, color, re] = src;
    const m = (t.description || '').match(re);
    t[key].link = m?.[1] || null;
    if (m) t.description = t.description.replace(re, '').trim();
    if (!(t.labels || []).some((l) => l.toLowerCase() === label)) t.labels = [...(t.labels || []), label];
    if (!state.labels.some((l) => l.name.toLowerCase() === label)) state.labels.push({ id: uid('l'), name: label, color, favorite: false, order: state.labels.length });
  }
  // "Double-check" became "Think harder"
  if ('doubleCheck' in state.settings) { state.settings.thinkMore = state.settings.thinkMore || state.settings.doubleCheck; delete state.settings.doubleCheck; }
  Object.assign(state.ui, d.ui || {});
  state.ui.multiSelect = new Set();
}

let saveTimer = null;
export function save() {
  saveHooks.forEach((f) => { try { f(); } catch (e) { console.warn('save hook failed', e); } });
  clearTimeout(saveTimer);
  saveTimer = setTimeout(writeNow, 180);
}
function writeNow() {
  saveTimer = null;
  try { localStorage.setItem(KEY, JSON.stringify(persisted())); }
  catch (e) { console.warn('save failed', e); }
}
// A page being left can't wait out the debounce: an edit made just before closing the tab, or before a sign-in
// that leaves for Google, would otherwise never be written.
addEventListener('pagehide', () => { if (saveTimer) { clearTimeout(saveTimer); writeNow(); } });
export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return false;
    applyPersisted(JSON.parse(raw));
    return true;
  } catch (e) { console.warn('load failed', e); return false; }
}
export function resetAll() { localStorage.removeItem(KEY); location.reload(); }

/* ---------------- undo ----------------
   A copy of the work itself before each destructive change, popped by ⌘Z and the Undo toasts. 60 steps is far more
   than anyone walks back, and bounds the memory a long session holds.
   TODO(undo-persist): the stack is in memory only, so a reload empties it (Assist's change cards keep their own inverse
   and still undo). A bounded copy in sessionStorage would survive a reload without syncing. docs/known-gaps.md #3. */
const undoStack = [];
export function snapshot(label) {
  undoStack.push({
    label,
    data: JSON.stringify({ tasks: state.tasks, projects: state.projects, sections: state.sections, labels: state.labels, filters: state.filters }),
  });
  if (undoStack.length > 60) undoStack.shift();
}
export function undo() {
  const s = undoStack.pop();
  if (!s) return null;
  const d = JSON.parse(s.data);
  Object.assign(state, d);
  save(); emit();
  return s.label;
}
export const canUndo = () => undoStack.length > 0;

/* ---------------- activity log ---------------- */
export function logActivity(type, text, meta = {}) {
  state.activity.push({ id: uid('act'), type, text, at: Date.now(), ...meta });
  // enough for Insights' heat map and streaks; only the last 400 are saved (persisted), to keep the synced blob small
  if (state.activity.length > 500) state.activity.splice(0, state.activity.length - 500);
}

/* ---------------- lookups ---------------- */
export const getTask = (id) => state.tasks.find((t) => t.id === id);
export const getProject = (id) => state.projects.find((p) => p.id === id);
export const getSection = (id) => state.sections.find((s) => s.id === id);
export const getLabel = (name) => state.labels.find((l) => l.name === name);
export const getFilter = (id) => state.filters.find((f) => f.id === id);
export const inbox = () => state.projects.find((p) => p.inbox) || state.projects[0];

export const childrenOf = (taskId) => sortBy(state.tasks.filter((t) => t.parentId === taskId), (t) => t.order);
export const descendantsOf = (taskId) => { const out = []; const walk = (id) => childrenOf(id).forEach((c) => { out.push(c); walk(c.id); }); walk(taskId); return out; };
export const ancestorsOf = (taskId) => { const out = []; let t = getTask(taskId); while (t?.parentId) { t = getTask(t.parentId); if (!t) break; out.push(t); } return out; };
export const projectTasks = (pid, { includeDone = false } = {}) =>
  state.tasks.filter((t) => t.projectId === pid && (includeDone || !t.completed));
export const subprojects = (pid) => sortBy(state.projects.filter((p) => p.parentId === pid && !p.archived), (p) => p.order);
export const projectTree = (pid = null) => sortBy(state.projects.filter((p) => (p.parentId || null) === pid && !p.archived && !p.inbox), (p) => p.order);

export function projectPath(pid) {
  const out = []; let p = getProject(pid);
  while (p) { out.unshift(p); p = p.parentId ? getProject(p.parentId) : null; }
  return out;
}
/** All tasks in a project + its descendant projects. */
export function projectFamilyTasks(pid, opts) {
  const ids = [pid]; const walk = (id) => subprojects(id).forEach((p) => { ids.push(p.id); walk(p.id); });
  walk(pid);
  return ids.flatMap((id) => projectTasks(id, opts));
}

/* ---------------- dependencies ---------------- */
export const blockers = (t) => (t.dependsOn || []).map(getTask).filter((x) => x && !x.completed);
export const isBlocked = (t) => blockers(t).length > 0;
export const dependents = (id) => state.tasks.filter((t) => (t.dependsOn || []).includes(id) && !t.completed);

/** Detect cycles in the dependency graph; returns array of id-cycles. */
export function findCycles() {
  const cycles = [], color = {}, stack = [];
  const visit = (id) => {
    color[id] = 1; stack.push(id);
    for (const dep of getTask(id)?.dependsOn || []) {
      if (!getTask(dep)) continue;
      if (color[dep] === 1) cycles.push(stack.slice(stack.indexOf(dep)).concat(dep));
      else if (!color[dep]) visit(dep);
    }
    color[id] = 2; stack.pop();
  };
  state.tasks.filter((t) => !t.completed).forEach((t) => { if (!color[t.id]) visit(t.id); });
  return cycles;
}
/** Topological order (dependencies first). Falls back gracefully on cycles. */
export function topoSort(tasks) {
  const ids = new Set(tasks.map((t) => t.id)), seen = {}, out = [];
  const visit = (t) => {
    if (seen[t.id]) return; seen[t.id] = 1;
    for (const d of t.dependsOn || []) if (ids.has(d)) visit(getTask(d));
    seen[t.id] = 2; out.push(t);
  };
  tasks.forEach(visit);
  return out;
}

/* ---------------- mutations ---------------- */
export function addTask(data = {}, { silent = false } = {}) {
  const projectId = data.projectId || inbox()?.id;
  const siblings = state.tasks.filter((t) => t.projectId === projectId && (t.parentId || null) === (data.parentId || null));
  const t = {
    id: uid('t'), content: '', description: '', projectId,
    sectionId: data.sectionId || null, parentId: data.parentId || null,
    priority: 4, labels: [], due: null, deadline: null, duration: null,
    dependsOn: [], energy: null, timeBlock: null, comments: [], reminders: [],
    completed: false, completedAt: null, createdAt: Date.now(),
    order: siblings.length ? Math.max(...siblings.map((s) => s.order ?? 0)) + 1 : 0,
    aiMeta: null,
    ...data,
  };
  // What Assist set, so a later edit by the user can be read as a correction it should learn from.
  if (t.aiMeta?.generated && !t.aiMeta.orig) t.aiMeta = { ...t.aiMeta, orig: taskShape(t) };
  state.tasks.push(t);
  if (!silent) { logActivity('add', `Added “${t.content}”`, { taskId: t.id }); save(); emit(); }
  return t;
}
/** The parts of a task a correction is about: what it says, when, how long, how urgent, where. */
export const taskShape = (t) => ({
  content: t.content, date: t.due?.date || null, time: t.due?.time || null,
  duration: t.duration || null, priority: t.priority || 4, projectId: t.projectId,
});

/* ---------------- Assist's memory ---------------- */
const MAX_NOTES = 30;
/** source: 'told' (the user said so), 'noticed' (Assist saw a pattern), 'asked' (an answer to its question). */
export function addNote(text, source = 'told') {
  const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!clean) return null;
  const notes = state.memory.notes;
  if (notes.some((n) => n.text.toLowerCase() === clean.toLowerCase())) return null;
  const note = { id: uid('n'), text: clean, source, at: Date.now() };
  notes.push(note);
  // Full: the oldest thing it noticed goes first, since what the user said outranks what was inferred.
  while (notes.length > MAX_NOTES) {
    const i = notes.findIndex((n) => n.source === 'noticed');
    notes.splice(i >= 0 ? i : 0, 1);
  }
  save(); emit();
  return note;
}
export function updateNote(id, text) {
  const n = state.memory.notes.find((x) => x.id === id);
  const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!n || !clean) return;
  n.text = clean; n.at = Date.now();
  save(); emit();
}
export function removeNote(id) {
  state.memory.notes = state.memory.notes.filter((n) => n.id !== id);
  save(); emit();
}

export function updateTask(id, patch, { silent = false } = {}) {
  const t = getTask(id); if (!t) return null;
  Object.assign(t, patch);
  if (!silent) { save(); emit(); }
  return t;
}
export function deleteTask(id, { cascade = true } = {}) {
  const kill = new Set([id]);
  if (cascade) descendantsOf(id).forEach((d) => kill.add(d.id));
  state.tasks = state.tasks.filter((t) => !kill.has(t.id));
  state.tasks.forEach((t) => { if (t.dependsOn?.length) t.dependsOn = t.dependsOn.filter((d) => !kill.has(d)); });
  if (kill.has(state.ui.selectedTask)) state.ui.selectedTask = null;
  save(); emit();
  return kill.size;
}

/** Complete/uncomplete. Handles recurrence + subtask cascade. */
export function toggleTask(id) {
  const t = getTask(id); if (!t) return;
  if (t.completed) {
    t.completed = false; t.completedAt = null;
    logActivity('uncomplete', `Reopened “${t.content}”`, { taskId: id });
  } else {
    if (t.due?.recurring) {
      const next = nextOccurrence(t.due, t.due.date || today());
      if (next) {
        logActivity('complete', `Completed “${t.content}” (recurring)`, { taskId: id, karma: karmaFor(t) });
        t.due = { ...t.due, date: next };
        if (t.timeBlock) t.timeBlock = null;
        save(); emit(); return;
      }
    }
    t.completed = true; t.completedAt = Date.now();
    descendantsOf(id).forEach((d) => { if (!d.completed) { d.completed = true; d.completedAt = Date.now(); } });
    logActivity('complete', `Completed “${t.content}”`, { taskId: id, karma: karmaFor(t) });
  }
  save(); emit();
}
// Points for finishing, in the spirit of Todoist's karma: more for what mattered more, a little extra for keeping a date.
export const karmaFor = (t) => ({ 1: 8, 2: 6, 3: 4, 4: 3 }[t.priority] || 3) + (t.due ? 2 : 0);

export function moveTask(id, { projectId, sectionId, parentId, beforeId, afterId }) {
  const t = getTask(id); if (!t) return;
  if (projectId !== undefined && projectId !== t.projectId) {
    descendantsOf(id).forEach((d) => { d.projectId = projectId; d.sectionId = null; });
    t.projectId = projectId; t.sectionId = null;
  }
  if (sectionId !== undefined) t.sectionId = sectionId;
  if (parentId !== undefined) {
    if (parentId && (parentId === id || descendantsOf(id).some((d) => d.id === parentId))) return; // no cycles
    t.parentId = parentId;
  }
  const peers = sortBy(state.tasks.filter((x) => x.id !== id && x.projectId === t.projectId && (x.parentId || null) === (t.parentId || null) && (x.sectionId || null) === (t.sectionId || null)), (x) => x.order);
  let idx = peers.length;
  if (beforeId) idx = Math.max(0, peers.findIndex((p) => p.id === beforeId));
  else if (afterId) idx = peers.findIndex((p) => p.id === afterId) + 1;
  peers.splice(idx, 0, t);
  peers.forEach((p, i) => { p.order = i; });
  save(); emit();
}

/* A day's hand order, for the views where a day is the list (Today, Upcoming): where a task was put down is where
   it stays, rather than re-sorting under the pointer. Kept with its date, so a task moved to another day by any
   other means simply has no place there yet and goes after the ones arranged by hand. */
export const dayRank = (t) => (t.dayOrder && t.dayOrder.date === t.due?.date ? t.dayOrder.i : Infinity);
export function setDayOrder(date, ids) {
  ids.forEach((id, i) => { const t = getTask(id); if (t) t.dayOrder = { date, i }; });
  save(); emit();
}

/* projects */
/* What a project's name comes down to when a person or the model writes it: case, a leading #, spacing, punctuation,
   accents and emoji don't count. Matching on the bare name made a second "School" whenever the model wrote "#School"
   (the form the task list it reads uses) or the real one was "📚 School". */
export const projectKey = (name) => String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** The open project a name refers to, or null. "Work / Q3 Report" finds the sub-project, "Biology project" finds
    "Biology", and "Inbox" finds the inbox whatever it is called. */
export function projectNamed(name) {
  const raw = String(name || '').trim();
  if (!raw) return null;
  const open = state.projects.filter((p) => !p.archived);
  const find = (s) => {
    const k = projectKey(s);
    return k ? open.find((p) => projectKey(p.name) === k) : open.find((p) => p.name.trim().toLowerCase() === s.trim().toLowerCase());
  };
  const tail = raw.split(/\s*[/>›»]\s*/).pop();
  return find(raw) || (tail !== raw && find(tail)) || find(raw.replace(/\s+project$/i, ''))
    || (projectKey(raw) === 'inbox' ? inbox() : null) || null;
}
export function addProject(data = {}) {
  const p = {
    id: uid('p'), name: 'New project', color: 'charcoal', parentId: null,
    favorite: false, archived: false, inbox: false, view: 'list',
    order: state.projects.length, createdAt: Date.now(), goal: '', deadline: null,
    ...data,
  };
  state.projects.push(p); save(); emit(); return p;
}
export function updateProject(id, patch) { const p = getProject(id); if (p) { Object.assign(p, patch); save(); emit(); } return p; }
export function deleteProject(id) {
  const ids = [id]; const walk = (x) => state.projects.filter((p) => p.parentId === x).forEach((p) => { ids.push(p.id); walk(p.id); });
  walk(id);
  state.tasks = state.tasks.filter((t) => !ids.includes(t.projectId));
  state.sections = state.sections.filter((s) => !ids.includes(s.projectId));
  state.projects = state.projects.filter((p) => !ids.includes(p.id));
  if (state.ui.view.type === 'project' && ids.includes(state.ui.view.id)) state.ui.view = { type: 'today' };
  save(); emit();
}
export function addSection(projectId, name) {
  const peers = state.sections.filter((s) => s.projectId === projectId);
  const s = { id: uid('s'), projectId, name, order: peers.length, createdAt: Date.now() };
  state.sections.push(s); save(); emit(); return s;
}
export function deleteSection(id, { keepTasks = true } = {}) {
  if (keepTasks) state.tasks.forEach((t) => { if (t.sectionId === id) t.sectionId = null; });
  else state.tasks = state.tasks.filter((t) => t.sectionId !== id);
  state.sections = state.sections.filter((s) => s.id !== id);
  save(); emit();
}
export function addLabel(name, color = 'sky') {
  if (!name) return null;
  const ex = getLabel(name); if (ex) return ex;
  const l = { id: uid('l'), name, color, favorite: false, order: state.labels.length };
  state.labels.push(l); save(); emit(); return l;
}
export function deleteLabel(name) {
  state.labels = state.labels.filter((l) => l.name !== name);
  state.tasks.forEach((t) => { t.labels = (t.labels || []).filter((x) => x !== name); });
  save(); emit();
}
export function addFilter(data) {
  const f = { id: uid('f'), name: 'New filter', query: '', color: 'indigo', favorite: false, order: state.filters.length, ...data };
  state.filters.push(f); save(); emit(); return f;
}
export function deleteFilter(id) { state.filters = state.filters.filter((f) => f.id !== id); save(); emit(); }

/* ---------------- derived / stats ---------------- */
export const isOverdue = (t) => !t.completed && t.due?.date && dayDiff(t.due.date, today()) < 0;
export const isToday = (t) => !t.completed && t.due?.date && t.due.date <= today();

export function counts() {
  const t = today();
  const active = state.tasks.filter((x) => !x.completed);
  return {
    inbox: active.filter((x) => x.projectId === inbox()?.id).length,
    today: active.filter((x) => x.due?.date && x.due.date <= t).length,
    overdue: active.filter((x) => x.due?.date && x.due.date < t).length,
    upcoming: active.filter((x) => x.due?.date && x.due.date > t && dayDiff(x.due.date, t) <= 30).length,
  };
}

export function karmaStats() {
  const done = state.tasks.filter((t) => t.completed && t.completedAt);
  const byDay = {};
  for (const a of state.activity) if (a.type === 'complete') { const d = ymd(new Date(a.at)); byDay[d] = (byDay[d] || 0) + 1; }
  for (const t of done) { const d = ymd(new Date(t.completedAt)); if (!byDay[d]) byDay[d] = (byDay[d] || 0) + 1; }
  const karma = sum(state.activity.filter((a) => a.type === 'complete').map((a) => a.karma || 4));
  // streak
  let streak = 0, cur = today();
  if (!byDay[cur]) cur = addDays(cur, -1);
  while ((byDay[cur] || 0) >= 1) { streak++; cur = addDays(cur, -1); }
  // Each level takes two to three times the last, so the first come within days of use and the last take years.
  const levels = [['Beginner', 0], ['Novice', 200], ['Intermediate', 700], ['Professional', 1800], ['Expert', 4000], ['Master', 9000], ['Grandmaster', 20000], ['Enlightened', 50000]];
  let li = 0; for (let i = 0; i < levels.length; i++) if (karma >= levels[i][1]) li = i;
  const nextAt = levels[li + 1]?.[1] ?? null;
  return {
    karma, level: levels[li][0], nextAt, prevAt: levels[li][1], streak, byDay,
    todayDone: byDay[today()] || 0,
    weekDone: sum(Array.from({ length: 7 }, (_, i) => byDay[addDays(today(), -i)] || 0)),
    totalDone: done.length,
  };
}

/** Estimated minutes of work due on a given day (for load balancing). */
export function loadForDay(day) {
  // an unestimated task counts as half an hour: small enough not to cry wolf, big enough that ten of them show
  return sum(state.tasks.filter((t) => !t.completed && t.due?.date === day).map((t) => t.duration || 30));
}
export function capacityForDay(day) {
  const s = state.settings;
  if (!s.workDays.includes(parseYmd(day).getDay())) return 0;
  return s.dailyCapMin;
}

export { DEFAULT_SETTINGS };
