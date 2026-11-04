/* ---------------------------------------------------------------
   commands.js — what the Assist slash commands do.

   Each command runs straight away and returns one message for the
   thread: a sentence, an optional change card carrying everything
   needed to undo it or edit the individual items, and — for the
   read-only ones — a report that the panel renders live.
   --------------------------------------------------------------- */
import { addDays, clamp, fmtDate, fmtDur, fmtTime, sortBy, sum, today, startOfWeek } from '../util.js';
import { parseDatePhrase } from '../nlp.js';
import {
  state, getTask, getProject, addTask, updateTask, deleteTask, deleteProject, childrenOf,
  addSection, snapshot, save, emit, logActivity, inbox, projectFamilyTasks,
} from '../store.js';
import {
  decomposeTask, decomposeProject, critique, planSchedule, applyPlan,
  dailyPlan, weeklyReview, extractTasks,
} from '../ai/engine.js';

/** The menu behind `/`, in the order it is shown. `arg` says what the
    words after the command are read as, since every command takes some. */
export const COMMANDS = [
  { cmd: '/brief', title: 'Brief me on today', desc: 'What’s due, what slipped, where to start', arg: 'a day — “tomorrow”, “friday”', run: runBrief },
  { cmd: '/breakdown', title: 'Break down a task', desc: 'Split into steps with estimates', arg: 'a task name, and how fine to cut it', run: runBreakdown },
  { cmd: '/review', title: 'Review my plan', desc: 'Spot overload and conflicts', arg: 'a project, @label or “overdue”', run: runReview },
  { cmd: '/timeblock', title: 'Time-block my day', desc: 'Place tasks into free time', arg: 'what to place, and the window', run: runTimeblock },
  { cmd: '/extract', title: 'Extract tasks', desc: 'From notes, an email or a syllabus', arg: 'the notes — #project to file them', run: runExtract },
  { cmd: '/week', title: 'Review the week', desc: 'What landed, what slipped', arg: '“last week”, or “3 weeks ago”', run: runWeek },
];

/** The names the rest of the app already calls openAI() with. */
export const ALIASES = {
  brief: '/brief', decompose: '/breakdown', breakdown: '/breakdown', decomposeProject: '/breakdown',
  critique: '/review', schedule: '/timeblock', timeblock: '/timeblock', extract: '/extract',
  review: '/week', week: '/week',
};

export const findCommand = (name) => COMMANDS.find((c) => c.cmd === String(name || '').toLowerCase());

/* ---------------- undo ----------------
   The global snapshot stack can only unwind the most recent change, but a
   card may be undone long after other edits. So each card carries its own
   inverse: what was created, and what the touched tasks looked like before. */
export const before = (ids) => ids.map((id) => getTask(id)).filter(Boolean).map((t) => JSON.parse(JSON.stringify(t)));

export function undoChange(change) {
  snapshot('undo assist change');
  for (const id of change.undo?.created || []) if (getTask(id)) deleteTask(id);
  for (const snap of change.undo?.before || []) {
    const t = getTask(snap.id);
    if (t) Object.assign(t, snap);
    else state.tasks.push(snap);
  }
  // Projects the change made go too, unless something has been put in them since.
  for (const id of change.undo?.projects || []) {
    if (getProject(id) && !state.tasks.some((t) => t.projectId === id) && !state.projects.some((p) => p.parentId === id)) deleteProject(id);
  }
  change.undone = true;
  save(); emit();
}

const trim = (s, n = 44) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const cap1 = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);

/* ================================================================
   Reading the words after a command

   Being able to keep typing is only worth something if the words are
   used, so each command reads the rest of the line: a task or project
   to work on, a day to look at, a window to fill, how fine to cut.
   Whatever a command cannot place is said out loud rather than
   silently dropped — a context that quietly does nothing is worse
   than no context at all.
   ================================================================ */
const words = (s) => String(s || '').trim().replace(/\s+/g, ' ');
const STOP = /^(the|a|an|my|me|our|on|for|of|to|in|into|at|about|please|all|and|some|this|that|it|is|are|up)$/;
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const meaningful = (s) => words(s).split(' ').filter((w) => w && !STOP.test(w.toLowerCase())).join(' ');

/** Run a pattern over the text and hand back what is left without it. */
function take(text, re) {
  const s = words(text);
  const m = s.match(re);
  if (!m) return { m: null, rest: s };
  return { m, rest: words(s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length)) };
}

/** Anything left over that the command could not use. */
function unused(rest) {
  const left = meaningful(rest);
  return left ? `I couldn’t place “${left}” — it matched no task, project, label or date.` : null;
}

const dayPhrase = (d) => {
  const f = fmtDate(d);
  return d === today() ? 'today'
    : /^(Tomorrow|Yesterday|[A-Z][a-z]+day)$/.test(f) ? f.toLowerCase() : `on ${f}`;
};

/** A day phrase at either end of the text: "tomorrow", "next friday", "Nov 3". */
function takeDay(text, base = today()) {
  const parts = words(text).split(' ').filter(Boolean);
  for (let n = Math.min(4, parts.length); n >= 1; n--) {
    for (const head of [parts.length - n, 0]) {
      const hit = parseDatePhrase(parts.slice(head, head + n).join(' '), base);
      if (hit?.date) return { day: hit.date, rest: [...parts.slice(0, head), ...parts.slice(head + n)].join(' ') };
    }
  }
  return { day: null, rest: words(text) };
}

/** A planning window: "next 3 days", "this week", "tomorrow". */
function takeWindow(text) {
  let { m, rest } = take(text, /\b(?:over |across |within |in )?(?:the )?(?:next |coming )?(\d+)\s*(day|week)s?\b/i);
  if (m) {
    const days = clamp(+m[1] * (/week/i.test(m[2]) ? 7 : 1), 1, 90);
    return { days, from: today(), label: `over the next ${plural(days, 'day')}`, rest };
  }
  ({ m, rest } = take(text, /\b(this|next)\s+(week|fortnight|month)\b/i));
  if (m) {
    const len = { week: 7, fortnight: 14, month: 30 }[m[2].toLowerCase()];
    const next = /next/i.test(m[1]);
    return { days: len, from: next ? addDays(today(), len) : today(), label: `${m[1].toLowerCase()} ${m[2].toLowerCase()}`, rest };
  }
  ({ m, rest } = take(text, /\b(today|tomorrow)\b/i));
  if (m) {
    const tm = /tomorrow/i.test(m[1]);
    return { days: 1, from: tm ? addDays(today(), 1) : today(), label: tm ? 'tomorrow' : 'today', rest };
  }
  return { days: null, from: null, label: null, rest: words(text) };
}

/** `#Project` — the explicit form, same as quick-add uses. */
function takeHashProject(text) {
  const s = String(text || '');
  for (const p of sortBy(state.projects.filter((x) => !x.archived && x.name), (x) => -x.name.length)) {
    const i = s.toLowerCase().indexOf('#' + p.name.toLowerCase());
    if (i >= 0) return { project: p, rest: (s.slice(0, i) + ' ' + s.slice(i + 1 + p.name.length)).replace(/[ \t]{2,}/g, ' ').trim() };
  }
  return { project: null, rest: s };
}

/** A project named in passing: "/review the launch plan". */
function takeProject(text) {
  const s = words(text);
  if (!s) return { project: null, rest: '' };
  const hash = takeHashProject(s);
  if (hash.project) return hash;
  const pool = state.projects.filter((p) => !p.archived && p.name && p.name.length > 2);
  const named = sortBy(pool.filter((p) => s.toLowerCase().includes(p.name.toLowerCase())), (p) => -p.name.length)[0];
  if (named) return { project: named, rest: take(s, new RegExp(escRe(named.name), 'i')).rest };
  const whole = sortBy(pool.filter((p) => p.name.toLowerCase().includes(s.toLowerCase())), (p) => p.name.length)[0];
  return whole ? { project: whole, rest: '' } : { project: null, rest: s };
}

/** How well a task answers the words typed. 2.5+ means "this is the one".
    The title carries more weight than the body, and between two titles that
    both contain the phrase the shorter one is the tighter fit. */
function scoreTask(q, t) {
  const title = t.content.toLowerCase();
  const s = words(q).toLowerCase();
  if (!s) return 0;
  if (title.includes(s)) return 4 + s.length / (title.length + 1);
  const body = `${title} ${(t.description || '').toLowerCase()}`;
  if (body.includes(s)) return 3;
  const ws = s.split(' ').filter((w) => w.length > 2 && !STOP.test(w));
  if (!ws.length) return 0;
  if (ws.every((w) => title.includes(w))) return 2.5 + 1 / (title.length + 1);
  const hit = ws.filter((w) => body.includes(w)).length;
  return hit === ws.length ? 2.5 : hit / ws.length;
}

function findTask(q, preferProjectId) {
  if (!meaningful(q)) return { task: null, candidates: [] };
  const scored = state.tasks.filter((t) => !t.completed)
    .map((t) => ({ t, s: scoreTask(q, t) + (preferProjectId && t.projectId === preferProjectId ? 0.2 : 0) }))
    .filter((x) => x.s > 0.3);
  const ranked = sortBy(scored, (x) => -x.s);
  return { task: ranked[0]?.s >= 2.5 ? ranked[0].t : null, candidates: ranked.slice(0, 8).map((x) => x.t) };
}

/** Which tasks a command should act on, read off the words given. */
function resolveScope(text) {
  const open = () => state.tasks.filter((t) => !t.completed);
  let { m, rest } = take(text, /(?:^|\s)@([\w-]+)/);
  if (m) {
    const lab = m[1].toLowerCase();
    const hit = open().filter((t) => (t.labels || []).some((l) => String(l).toLowerCase() === lab));
    if (hit.length) return { tasks: hit, label: `@${m[1]}`, rest };
  }
  ({ m, rest } = take(rest, /\b(overdue|slipped|late)\b/i));
  if (m) return { tasks: open().filter((t) => t.due?.date && t.due.date < today()), label: 'your overdue work', rest };

  ({ m, rest } = take(rest, /\binbox\b/i));
  if (m) { const id = inbox()?.id; return { tasks: open().filter((t) => t.projectId === id), label: 'your inbox', rest }; }

  ({ m, rest } = take(rest, /\b(?:p|priority )([1-4])\b/i));
  if (m) { const p = +m[1]; return { tasks: open().filter((t) => t.priority === p), label: `your priority ${p} work`, rest }; }

  const proj = takeProject(rest);
  if (proj.project) {
    return {
      project: proj.project, label: proj.project.name, rest: proj.rest,
      tasks: projectFamilyTasks(proj.project.id).filter((t) => !t.completed),
    };
  }
  return { tasks: null, label: null, rest };
}

/** "into tiny steps", "in 5 parts", "high level". */
function takeGranularity(text) {
  const out = { granularity: null, maxSteps: null };
  let { m, rest } = take(text, /\b(?:in(?:to)?\s+)?(\d{1,2})\s*(?:steps|parts|chunks|pieces|bits)\b/i);
  if (m) out.maxSteps = clamp(+m[1], 2, 12);
  const FINE = /tiny|small|fine|detailed|granular|micro|short/i;
  ({ m, rest } = take(rest, /\b(?:in(?:to)?\s+)?(tiny|small|fine|detailed|granular|micro|short|big|large|coarse|rough|broad|chunky)(?:[- ]grained)?\s+(?:steps|parts|chunks|pieces|bits)\b/i));
  if (m) out.granularity = FINE.test(m[1]) ? 'fine' : 'coarse';
  if (!out.granularity) {
    ({ m, rest } = take(rest, /\b(high[- ]level|fine[- ]grained|in detail|in depth)\b/i));
    if (m) out.granularity = /high/i.test(m[1]) ? 'coarse' : 'fine';
  }
  ({ rest } = take(rest, /\b(?:in(?:to)?\s+)?(?:steps|parts|chunks|pieces|bits)\b/i));
  return { ...out, rest };
}

/* ================================================================
   /brief · /review · /week — these only read
   ================================================================ */
async function runBrief(ctx = {}) {
  const { day, rest } = takeDay(ctx.text);
  const when = day || today();
  const plan = await dailyPlan(when);
  const n = plan.picks.length;
  return {
    text: n ? `{{hl}}${plural(n, 'thing')} to commit to{{/hl}} ${dayPhrase(when)} — ${fmtDur(plan.load) || 'nothing'} against a ${fmtDur(plan.cap)} day.`
            : `Nothing is due ${dayPhrase(when)}.`,
    note: unused(rest),
    report: { kind: 'brief', data: plan },
  };
}

async function runReview(ctx = {}) {
  const scope = resolveScope(ctx.text);
  let { project = null, tasks = null, label, rest } = scope;

  if (!project && !tasks && rest) {                 // a task named outright narrows it to that branch
    const hit = findTask(rest, ctx.projectId);
    if (hit.task) { tasks = [hit.task, ...childrenOf(hit.task.id)]; label = `“${trim(hit.task.content, 28)}”`; rest = ''; }
  }
  if (!project && !tasks && ctx.projectId) { project = getProject(ctx.projectId); label = project?.name; }

  const res = await critique(project ? { project } : tasks ? { tasks } : {});
  const high = res.findings.filter((f) => f.severity === 'high').length;
  const what = label || 'your open work';
  return {
    text: res.findings.length
      ? `{{hl}}${plural(res.findings.length, 'thing')} to look at{{/hl}} in ${what}${high ? `, ${high} that will bite` : ''}.`
      : `${label ? cap1(what) : 'Your plan'} looks sound — nothing to flag.`,
    note: unused(rest),
    report: { kind: 'review', data: { res, project, label } },
  };
}

async function runWeek(ctx = {}) {
  const { m, rest } = take(ctx.text, /\b(?:(last|previous|this)\s+week|(\d+)\s*weeks?\s+ago)\b/i);
  const back = m ? (m[2] ? clamp(+m[2], 0, 52) : /last|previous/i.test(m[1]) ? 1 : 0) : 0;
  const r = weeklyReview(back);
  const label = back === 0 ? 'this week' : back === 1 ? 'last week' : `${back} weeks ago`;
  return {
    text: `{{hl}}${r.done.length} finished{{/hl}} ${label} · ${r.created.length} added · ${r.slipped.length} slipped.`,
    note: unused(rest),
    report: { kind: 'week', data: r },
  };
}

/* ================================================================
   /breakdown — splits a task, and creates the steps right away
   ================================================================ */
async function runBreakdown(ctx = {}) {
  const g = takeGranularity(ctx.text);
  let rest = g.rest;
  const opts = { granularity: g.granularity || ctx.granularity || 'normal' };
  if (g.maxSteps) opts.maxSteps = g.maxSteps;

  let task = ctx.taskId ? getTask(ctx.taskId) : null;
  if (!task && rest) {
    const hit = findTask(rest, ctx.projectId);
    if (hit.task) { task = hit.task; rest = ''; }
    else {
      const proj = takeProject(rest);
      if (proj.project) return breakdownProject(proj.project, unused(proj.rest));
      return { text: `Nothing open matches “${words(rest)}”. Pick the one you meant:`, pick: rest };
    }
  }
  if (!task) {
    if (ctx.projectId) return breakdownProject(getProject(ctx.projectId), unused(rest));
    return { text: 'Which task should I break down?', pick: true };
  }

  const res = await decomposeTask(task, opts);
  if (!res.subtasks.length) return { text: `I couldn’t find a sensible split for “${trim(task.content)}”.`, note: unused(rest) };

  snapshot('break down task');
  const made = res.subtasks.map((s, i) => addTask({
    content: s.content, projectId: task.projectId, sectionId: task.sectionId, parentId: task.id,
    duration: s.duration, energy: s.energy, priority: task.priority === 1 ? 2 : task.priority,
    description: s.note || '', order: i,
    aiMeta: { generated: true, at: Date.now(), from: task.id },
  }, { silent: true }));
  const touched = before([task.id]);
  if (!task.duration) updateTask(task.id, { duration: sum(res.subtasks.map((s) => s.duration)) }, { silent: true });
  state.ui.expanded[task.id] = true;
  logActivity('ai', `Broke “${task.content}” into ${made.length} steps`);
  save(); emit();

  const how = g.maxSteps ? ` — held to ${g.maxSteps}` : g.granularity === 'fine' ? ' — cut small' : g.granularity === 'coarse' ? ' — kept coarse' : '';
  return {
    text: `{{hl}}Added ${made.length} steps{{/hl}} under “${trim(task.content)}”${how}.`,
    note: unused(rest),
    change: {
      from: trim(task.content, 22), to: `${made.length} steps`, count: fmtDur(res.totalMin),
      items: made.map((t) => t.content), ids: made.map((t) => t.id), edit: 'tasks',
      undo: { created: made.map((t) => t.id), before: touched },
    },
  };
}

async function breakdownProject(project, note) {
  if (!project) return { text: 'That project no longer exists.' };
  const res = await decomposeProject(project);
  snapshot('build project plan');
  const made = [];
  for (const s of res.sections) {
    const existing = state.sections.find((x) => x.projectId === project.id && x.name.toLowerCase() === s.name.toLowerCase());
    const sec = existing || addSection(project.id, s.name);
    s.tasks.forEach((t, i) => made.push(addTask({
      content: t.content, projectId: project.id, sectionId: sec.id, duration: t.duration,
      energy: t.energy, description: t.note || '', order: i, aiMeta: { generated: true, at: Date.now() },
    }, { silent: true })));
  }
  save(); emit();
  return {
    text: `{{hl}}Built a ${res.sections.length}-phase plan{{/hl}} for ${project.name}.`,
    note,
    change: {
      from: project.name, to: `${res.sections.length} phases`, count: plural(made.length, 'task'),
      items: made.map((t) => t.content), ids: made.map((t) => t.id), edit: 'tasks',
      undo: { created: made.map((t) => t.id), before: [] },
    },
  };
}

/* ================================================================
   /timeblock — places work in the calendar, then reports it
   ================================================================ */
async function runTimeblock(ctx = {}) {
  const win = takeWindow(ctx.text);
  const scope = resolveScope(win.rest);
  let { tasks = null, label = null, rest } = scope;
  let named = false;

  if (ctx.taskIds) { tasks = ctx.taskIds.map(getTask).filter(Boolean); label = null; named = true; }
  else if (!tasks && rest) {
    const hit = findTask(rest, ctx.projectId);
    if (hit.task) { tasks = [hit.task]; label = `“${trim(hit.task.content, 28)}”`; rest = ''; named = true; }
  }
  if (!tasks && ctx.projectId) { tasks = projectFamilyTasks(ctx.projectId); label = getProject(ctx.projectId)?.name; }
  if (!tasks) {
    // the default sweep: leaf work that has no time against it yet
    tasks = state.tasks.filter((t) => !t.completed && !childrenOf(t.id).some((c) => !c.completed) && !(t.timeBlock || []).length);
  }
  // A task with a set time is an appointment: it is on the calendar already and the planner works around it. Swept up
  // with the rest, it was given blocks somewhere else while its time stayed, so a 3 PM call also showed up at 10.
  tasks = tasks.filter((t) => !t.completed && (named || !t.due?.time));
  if (!tasks.length) {
    return { text: label ? `Nothing open in ${label} to place.` : 'Everything in scope already has time blocked against it.', note: unused(rest) };
  }

  const plan = planSchedule(tasks, { days: win.days || ctx.days || 14, from: win.from || today() });
  if (!plan.blocks.length) {
    return {
      text: `There is no free working time ${win.label || 'in the window'} — nothing could be placed.`,
      note: unused(rest), report: { kind: 'unplaced', data: plan },
    };
  }

  const ids = [...new Set(plan.blocks.map((b) => b.taskId))];
  const touched = before(ids);
  snapshot('time-block tasks');
  applyPlan(plan);
  const days = Object.keys(plan.byDay).sort();
  // A week with no working time left (a weekend, a late Friday) puts everything into the next one, which the
  // calendar isn't showing: move it to where the blocks start, or they seem not to have appeared at all.
  const shown = startOfWeek(state.ui.calAnchor || today(), state.settings.weekStart);
  if (days[0] && (days[0] < shown || days[0] > addDays(shown, 6))) state.ui.calAnchor = days[0];
  save(); emit();

  const where = label ? ` from ${label}` : '';
  return {
    text: `{{hl}}Time-blocked ${plural(ids.length, 'task')}{{/hl}}${where} across ${plural(days.length, 'day')}${win.label ? `, ${win.label}` : ''}.`,
    note: unused(rest),
    change: {
      from: 'Unscheduled', to: 'Time-blocked', count: fmtDur(sum(plan.blocks.map((b) => b.minutes))),
      items: plan.blocks.slice(0, 12).map((b) => `${trim(b.task.content, 34)} · ${fmtDate(b.day, { weekday: false })} ${fmtTime(b.start.slice(11))}`),
      ids, edit: 'blocks',
      undo: { created: [], before: touched },
    },
    report: plan.unplaced.length ? { kind: 'unplaced', data: plan } : null,
  };
}

/* ================================================================
   /extract — notes in, tasks out
   ================================================================ */
async function runExtract(ctx = {}) {
  const dest = takeHashProject(ctx.text || '');          // newlines matter here, so nothing else is stripped
  const text = dest.rest.trim();
  const file = (ctx.files || []).find((f) => f.text != null);
  const source = text || file?.text || '';
  if (!source) {
    return { text: 'Paste the notes after the command — `/extract` then the text — or attach a text file, and I’ll pull the commitments out.' };
  }
  const projectId = dest.project?.id || ctx.projectId || inbox()?.id;
  const res = await extractTasks(source, { projectId });
  if (!res.tasks.length) return { text: 'Nothing in there reads as a commitment I could turn into a task.' };

  snapshot('extract tasks');
  const made = res.tasks.map((r) => addTask({
    content: r.content, projectId, due: r.due, priority: r.priority, duration: r.duration,
    labels: r.labels || [], energy: r.energy || null, aiMeta: { generated: true, at: Date.now() },
  }, { silent: true }));
  save(); emit();

  const into = getProject(projectId)?.name || 'Inbox';
  return {
    text: `{{hl}}Added ${plural(made.length, 'task')}{{/hl}} from your notes into ${into}.`,
    change: {
      from: text ? 'Notes' : file.name, to: into, count: plural(made.length, 'task'),
      items: made.map((t) => t.content), ids: made.map((t) => t.id), edit: 'tasks',
      undo: { created: made.map((t) => t.id), before: [] },
    },
  };
}

/** Context-aware chips above the composer; they change with the view. */
export function suggestionsFor(view) {
  const t = view?.type;
  if (t === 'inbox') return ['Triage inbox', 'Time-block tomorrow', 'Review plan'];
  if (t === 'today') return ['Brief me on today', 'Time-block my day', 'What’s overdue?'];
  if (t === 'upcoming' || t === 'planner') return ['Time-block my week', 'Review plan', 'What’s overloaded?'];
  if (t === 'project') return ['Review plan', 'Break into phases', 'Time-block the project'];
  if (t === 'stats') return ['Review the week', 'What slipped?', 'Review plan'];
  return ['Brief me on today', 'Time-block my day', 'Review plan'];
}

/** What a chip does: a command where there is one, otherwise a question. */
export const CHIP_COMMANDS = {
  'Triage inbox': { cmd: '/review', text: 'inbox' },
  'Review plan': { cmd: '/review' },
  'Brief me on today': { cmd: '/brief' },
  'Time-block my day': { cmd: '/timeblock', text: 'today' },
  'Time-block tomorrow': { cmd: '/timeblock', text: 'tomorrow' },
  'Time-block my week': { cmd: '/timeblock', text: 'this week' },
  'Time-block the project': { cmd: '/timeblock' },
  'Review the week': { cmd: '/week' },
  'Break into phases': { cmd: '/breakdown' },
};
