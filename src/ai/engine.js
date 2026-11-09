/* ---------------------------------------------------------------
   engine.js — orchestration layer between the AI modules and the UI.
   Resolves the `fix` descriptors produced by critique.js into real
   mutations (or into a UI request the panel handles).
   --------------------------------------------------------------- */
import { count } from '../metrics.js';
import { state, getTask, addTask, deleteTask, snapshot, save, emit, logActivity, projectFamilyTasks, capacityForDay } from '../store.js';
import { applyActions, summarize } from './chat.js';
import { today, addDays, fmtDate, sum, sortBy, parseYmd } from '../util.js';
import { planSchedule, applyPlan, urgency } from './schedule.js';
import { inferDuration, rewriteVague, boundScope } from './coach.js';

export { decomposeTask, decomposeProject, decomposeLocal, estimateMinutes, detectArchetype } from './decompose.js';
export { critique, structuralPass, reasoningPass, healthScore, criticalPath, FALLACIES } from './critique.js';
export { planSchedule, applyPlan, explainPlan, clearBlocks, loadProfile, freeSlots, urgency } from './schedule.js';
export { nextUp, dailyPlan, weeklyReview, projectHealth, extractTasks, rewriteVague, boundScope, inferDuration } from './coach.js';
export { llmReady, provider, llmStatus, testProvider, CLAUDE_MODELS, GEMINI_MODELS, ATTACHMENT_TYPES } from './llm.js';
export { askAssistant, applyActions, needsApproval, describe, summarize, chatReady, turnText } from './chat.js';
export { applyMemory, memoryText, calibration, aiCorrected } from './memory.js';
export { findTasksInEmails } from './inbox.js';

/**
 * Execute a fix descriptor.
 * @returns {{ok:boolean, message?:string, ui?:string, payload?:object}}
 */
export function applyFix(fix) {
  if (!fix) return { ok: false };
  count('fix_applied');
  const { kind, payload = {} } = fix;

  switch (kind) {
    /* ---- pure UI hand-offs ---- */
    case 'decompose':   return { ok: true, ui: 'decompose', payload };
    case 'openTask':    return { ok: true, ui: 'openTask', payload };
    case 'triage':      return { ok: true, ui: 'triage', payload };
    case 'editProject': return { ok: true, ui: 'editProject', payload };
    case 'review':      return { ok: true, ui: 'review', payload };
    case 'rewriteVague':
      return { ok: true, ui: 'rewrite', payload: { items: (payload.taskIds || []).map(getTask).filter(Boolean).map((t) => ({ taskId: t.id, ...rewriteVague(t) })) } };
    case 'boundScope':
      return { ok: true, ui: 'rewrite', payload: { items: (payload.taskIds || []).map(getTask).filter(Boolean).map((t) => ({ taskId: t.id, ...boundScope(t) })) } };

    /* ---- direct mutations ---- */
    case 'estimateAll': {
      snapshot('fill estimates');
      let n = 0;
      for (const id of payload.taskIds || []) {
        const t = getTask(id); if (!t || t.duration) continue;
        t.duration = inferDuration(t); n++;
      }
      commit(`Estimated ${n} tasks`);
      return { ok: true, message: `Added inferred estimates to ${n} tasks. They are a starting point — correct the ones that feel wrong and the capacity check gets sharper.` };
    }

    case 'setDue': {
      const t = getTask(payload.taskId); if (!t) return { ok: false };
      snapshot('reschedule');
      t.due = { ...(t.due || {}), date: payload.date };
      commit(`Moved “${t.content}” to ${fmtDate(payload.date)}`);
      return { ok: true, message: `Moved to ${fmtDate(payload.date)}.` };
    }

    case 'scheduleBlockers': {
      snapshot('schedule blockers');
      let d = today(), n = 0;
      for (const id of payload.taskIds || []) {
        const t = getTask(id); if (!t || t.due?.date) continue;
        d = nextWorkDay(d);
        t.due = { ...(t.due || {}), date: d };
        d = addDays(d, 1); n++;
      }
      commit(`Scheduled ${n} blockers`);
      return { ok: true, message: `Gave ${n} blocking task${n === 1 ? '' : 's'} a date, starting today. The work that depends on them now has something real underneath it.` };
    }

    case 'pullForward': {
      snapshot('pull forward');
      let n = 0;
      for (const id of payload.taskIds || []) {
        const t = getTask(id); if (!t?.due?.date) continue;
        let d = addDays(t.due.date, -(payload.days || 2));
        if (d < today()) d = today();
        t.due = { ...t.due, date: nextWorkDay(d, -1) };
        n++;
      }
      commit(`Pulled ${n} tasks forward`);
      return { ok: true, message: `Moved ${n} tasks ${payload.days || 2} days earlier. That gap is now your buffer — resist filling it.` };
    }

    case 'rebalance': {
      snapshot('rebalance days');
      const days = payload.days || [];
      let moved = 0;
      for (const day of days) {
        const tasks = sortBy(state.tasks.filter((t) => !t.completed && t.due?.date === day), (t) => urgency(t));
        let load = sum(tasks.map((t) => t.duration || inferDuration(t)));
        const cap = capacityForDay(day) || 0;
        while (load > (cap || 1) && tasks.length > 1) {
          const t = tasks.shift();                                  // least urgent first
          const target = findLightestDay(day, t);
          if (!target) break;
          t.due = { ...t.due, date: target };
          load -= t.duration || inferDuration(t);
          moved++;
        }
      }
      commit(`Rebalanced ${moved} tasks`);
      return { ok: true, message: moved ? `Moved ${moved} task${moved === 1 ? '' : 's'} to lighter days, least urgent first. Nothing was pushed past its deadline.` : 'No nearby day had room — the fix here is cutting scope, not shuffling it.' };
    }

    case 'demote': {
      snapshot('demote priorities');
      let n = 0;
      for (const id of payload.taskIds || []) { const t = getTask(id); if (t && t.priority === 1) { t.priority = 2; n++; } }
      commit(`Demoted ${n} tasks`);
      return { ok: true, message: `${n} tasks moved from P1 to P2. P1 means something again.` };
    }

    case 'addTasks': {
      snapshot('add missing steps');
      const pid = payload.projectId || state.projects[0]?.id;
      const added = (payload.tasks || []).map((t) => addTask({ ...t, projectId: pid, aiMeta: { generated: true, at: Date.now() } }, { silent: true }));
      commit(`Added ${added.length} tasks`);
      return { ok: true, message: `Added ${added.length} step${added.length === 1 ? '' : 's'} to the plan.`, ui: 'refresh' };
    }

    case 'breakCycle': {
      const cycle = payload.cycle || [];
      if (cycle.length < 2) return { ok: false };
      snapshot('break dependency cycle');
      // drop the link into the task with the most other blockers (weakest justification)
      const pairs = [];
      for (let i = 0; i < cycle.length - 1; i++) pairs.push([cycle[i + 1], cycle[i]]);
      const weakest = sortBy(pairs, ([a]) => -((getTask(a)?.dependsOn || []).length))[0];
      const [taskId, depId] = weakest;
      const t = getTask(taskId);
      if (t) t.dependsOn = (t.dependsOn || []).filter((d) => d !== depId);
      commit('Broke dependency cycle');
      return { ok: true, message: `Removed “${getTask(depId)?.content}” as a blocker of “${t?.content}”. Check that this is the link that was wrong — the loop is gone either way, but only you know which direction was real.` };
    }

    case 'merge': {
      snapshot('merge duplicates');
      let n = 0;
      for (const [x, y] of payload.pairs || []) {
        const a = getTask(x), b = getTask(y);
        if (!a || !b) continue;
        // the older task stays, and takes in whatever the other one adds
        const [keep, drop] = (a.createdAt || 0) <= (b.createdAt || 0) ? [a, b] : [b, a];
        if (drop.description && drop.description !== keep.description) keep.description = [keep.description, drop.description].filter(Boolean).join('\n\n');
        keep.labels = [...new Set([...(keep.labels || []), ...(drop.labels || [])])];
        keep.comments = [...(keep.comments || []), ...(drop.comments || [])];
        if (!keep.due && drop.due) keep.due = drop.due;
        if (!keep.deadline && drop.deadline) keep.deadline = drop.deadline;
        keep.duration = Math.max(keep.duration || 0, drop.duration || 0) || null;
        keep.priority = Math.min(keep.priority || 4, drop.priority || 4);
        for (const t of state.tasks) {
          if (t.parentId === drop.id) t.parentId = keep.id;
          if (t.dependsOn?.includes(drop.id)) t.dependsOn = [...new Set(t.dependsOn.map((d) => (d === drop.id ? keep.id : d)))].filter((d) => d !== t.id);
        }
        deleteTask(drop.id, { cascade: false });
        n++;
      }
      commit(`Merged ${n} duplicate${n === 1 ? '' : 's'}`);
      return { ok: true, message: `Merged ${n} pair${n === 1 ? '' : 's'}. Each keeps the older task, with the other’s notes, labels and dates folded in.` };
    }

    case 'actions': {
      // The reviewer's own suggestion, already held to add/update/complete on real ids by critique.js.
      // A new task with no project of its own joins the project under review.
      const acts = (payload.actions || []).map((a) => (a.type === 'add' && !a.project && !a.parentId && payload.projectName ? { ...a, project: payload.projectName } : a));
      const res = applyActions(acts);
      const said = summarize(res);
      return { ok: true, message: `${said.charAt(0).toUpperCase()}${said.slice(1)}.` };
    }

    case 'autoSchedule': {
      const tasks = payload.projectId ? projectFamilyTasks(payload.projectId) : (payload.taskIds || []).map(getTask).filter(Boolean);
      const plan = planSchedule(tasks, { days: 21 });
      return { ok: true, ui: 'schedule', payload: { plan, tasks } };
    }

    default:
      return { ok: false, message: `Unknown fix: ${kind}` };
  }
}

function commit(label) { logActivity('ai', label); save(); emit(); }

function nextWorkDay(d, dir = 1) {
  let x = d, guard = 0;
  while (!state.settings.workDays.includes(parseYmd(x).getDay()) && guard++ < 14) x = addDays(x, dir);
  return x;
}
function findLightestDay(from, task) {
  const deadline = task.deadline || null;
  let best = null, bestLoad = Infinity;
  for (let i = 1; i <= 10; i++) {
    const d = addDays(from, i);
    if (deadline && d > deadline) break;
    const cap = capacityForDay(d);
    if (!cap) continue;
    const load = sum(state.tasks.filter((t) => !t.completed && t.due?.date === d).map((t) => t.duration || inferDuration(t)));
    if (load + (task.duration || inferDuration(task)) <= cap && load < bestLoad) { best = d; bestLoad = load; }
  }
  return best;
}
