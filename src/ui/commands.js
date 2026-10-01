/* ---------------------------------------------------------------
   commands.js — what the Assist slash commands do.

   Each command runs straight away and returns one message for the
   thread: a sentence, an optional change card carrying everything
   needed to undo it or edit the individual items, and — for the
   read-only ones — a report that the panel renders live.
   --------------------------------------------------------------- */
import { fmtDate, fmtDur, fmtTime, today, sum } from '../util.js';
import {
  state, getTask, getProject, addTask, updateTask, deleteTask, childrenOf,
  addSection, snapshot, save, emit, logActivity, inbox, projectFamilyTasks,
} from '../store.js';
import {
  decomposeTask, decomposeProject, critique, planSchedule, applyPlan,
  dailyPlan, weeklyReview, extractTasks,
} from '../ai/engine.js';

/** The menu behind `/`, in the order it is shown. */
export const COMMANDS = [
  { cmd: '/brief', title: 'Brief me on today', desc: 'What’s due, what slipped, where to start', run: runBrief },
  { cmd: '/breakdown', title: 'Break down a task', desc: 'Split into steps with estimates', run: runBreakdown },
  { cmd: '/review', title: 'Review my plan', desc: 'Spot overload and conflicts', run: runReview },
  { cmd: '/timeblock', title: 'Time-block my day', desc: 'Place tasks into free time', run: runTimeblock },
  { cmd: '/extract', title: 'Extract tasks', desc: 'From notes, an email or a syllabus', run: runExtract },
  { cmd: '/week', title: 'Review the week', desc: 'What landed, what slipped', run: runWeek },
];

/** The names the rest of the app already calls openAI() with. */
export const ALIASES = {
  brief: '/brief', decompose: '/breakdown', breakdown: '/breakdown', decomposeProject: '/breakdown',
  critique: '/review', schedule: '/timeblock', timeblock: '/timeblock', extract: '/extract',
  review: '/week', week: '/week',
};

export const findCommand = (name) => COMMANDS.find((c) => c.cmd === name);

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
  change.undone = true;
  save(); emit();
}

const trim = (s, n = 44) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));

/* ================================================================
   /brief · /review · /week — these only read
   ================================================================ */
async function runBrief() {
  const plan = await dailyPlan();
  const n = plan.picks.length;
  return {
    text: n ? `{{hl}}${n} to commit to{{/hl}} today — ${fmtDur(plan.load) || 'nothing'} against a ${fmtDur(plan.cap)} day.`
            : 'Nothing is due today.',
    report: { kind: 'brief', data: plan },
  };
}

async function runReview(ctx) {
  const project = ctx.projectId ? getProject(ctx.projectId) : null;
  const res = await critique({ project });
  const high = res.findings.filter((f) => f.severity === 'high').length;
  return {
    text: res.findings.length
      ? `{{hl}}${res.findings.length} thing${res.findings.length > 1 ? 's' : ''} to look at{{/hl}} in ${project ? project.name : 'your open work'}${high ? `, ${high} that will bite` : ''}.`
      : `${project ? project.name : 'Your plan'} looks sound — nothing to flag.`,
    report: { kind: 'review', data: { res, project } },
  };
}

async function runWeek() {
  const r = weeklyReview();
  return {
    text: `{{hl}}${r.done.length} finished{{/hl}} this week · ${r.created.length} added · ${r.slipped.length} slipped.`,
    report: { kind: 'week', data: r },
  };
}

/* ================================================================
   /breakdown — splits a task, and creates the steps right away
   ================================================================ */
async function runBreakdown(ctx = {}) {
  if (ctx.projectId && !ctx.taskId) return breakdownProject(getProject(ctx.projectId));

  const task = getTask(ctx.taskId);
  if (!task) return { text: 'Which task should I break down?', pick: true };

  const res = await decomposeTask(task, { granularity: ctx.granularity || 'normal' });
  if (!res.subtasks.length) return { text: `I couldn’t find a sensible split for “${trim(task.content)}”.` };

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

  return {
    text: `{{hl}}Added ${made.length} steps{{/hl}} under “${trim(task.content)}”.`,
    change: {
      from: trim(task.content, 22), to: `${made.length} steps`, count: fmtDur(res.totalMin),
      items: made.map((t) => t.content), ids: made.map((t) => t.id), edit: 'tasks',
      undo: { created: made.map((t) => t.id), before: touched },
    },
  };
}

async function breakdownProject(project) {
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
    change: {
      from: project.name, to: `${res.sections.length} phases`, count: `${made.length} tasks`,
      items: made.map((t) => t.content), ids: made.map((t) => t.id), edit: 'tasks',
      undo: { created: made.map((t) => t.id), before: [] },
    },
  };
}

/* ================================================================
   /timeblock — places work in the calendar, then reports it
   ================================================================ */
async function runTimeblock(ctx = {}) {
  let tasks;
  if (ctx.taskIds) tasks = ctx.taskIds.map(getTask).filter(Boolean);
  else if (ctx.projectId) tasks = projectFamilyTasks(ctx.projectId);
  else tasks = state.tasks.filter((t) => !t.completed && !childrenOf(t.id).some((c) => !c.completed) && !(t.timeBlock || []).length);
  tasks = tasks.filter((t) => !t.completed);
  if (!tasks.length) return { text: 'Everything in scope already has time blocked against it.' };

  const plan = planSchedule(tasks, { days: ctx.days || 14 });
  if (!plan.blocks.length) return { text: 'There is no free working time in the window — nothing could be placed.', report: { kind: 'unplaced', data: plan } };

  const ids = [...new Set(plan.blocks.map((b) => b.taskId))];
  const touched = before(ids);
  snapshot('time-block tasks');
  applyPlan(plan);
  save(); emit();

  const days = Object.keys(plan.byDay).sort();
  return {
    text: `{{hl}}Time-blocked ${ids.length} task${ids.length > 1 ? 's' : ''}{{/hl}} across ${days.length} day${days.length > 1 ? 's' : ''}.`,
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
  const text = (ctx.text || '').trim();
  const file = (ctx.files || []).find((f) => f.text != null);
  const source = text || file?.text || '';
  if (!source) {
    return { text: 'Paste the notes after the command — `/extract` then the text — or attach a text file, and I’ll pull the commitments out.' };
  }
  const projectId = ctx.projectId || inbox()?.id;
  const res = await extractTasks(source, { projectId });
  if (!res.tasks.length) return { text: 'Nothing in there reads as a commitment I could turn into a task.' };

  snapshot('extract tasks');
  const made = res.tasks.map((r) => addTask({
    content: r.content, projectId, due: r.due, priority: r.priority, duration: r.duration,
    labels: r.labels || [], energy: r.energy || null, aiMeta: { generated: true, at: Date.now() },
  }, { silent: true }));
  save(); emit();

  return {
    text: `{{hl}}Added ${made.length} task${made.length > 1 ? 's' : ''}{{/hl}} from your notes.`,
    change: {
      from: 'Notes', to: getProject(projectId)?.name || 'Inbox', count: `${made.length} task${made.length > 1 ? 's' : ''}`,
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
  'Triage inbox': '/review',
  'Review plan': '/review',
  'Brief me on today': '/brief',
  'Time-block my day': '/timeblock',
  'Time-block tomorrow': '/timeblock',
  'Time-block my week': '/timeblock',
  'Time-block the project': '/timeblock',
  'Review the week': '/week',
  'Break into phases': '/breakdown',
};
