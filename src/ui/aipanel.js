/* ---------------------------------------------------------------
   aipanel.js — the assistant surface.
   Tabs: Brief · Break down · Review plan · Time-block · Extract · Week
   --------------------------------------------------------------- */
import { el, $, clear, icon, fmtDate, fmtDur, fmtTime, today, addDays, sortBy, sum, uid } from '../util.js';
import {
  state, getTask, getProject, addTask, updateTask, deleteTask, childrenOf, snapshot, save,
  emit, projectFamilyTasks, logActivity, inbox,
} from '../store.js';
import { toastUndo, modal, spinner, md, ring, bar, segmented, emptyState } from './shell.js';
import { openDetail } from './detail.js';
import { renderChat } from './chat.js';
import {
  decomposeTask, decomposeProject, critique, applyFix, planSchedule, applyPlan,
  explainPlan, dailyPlan, weeklyReview, extractTasks, nextUp, llmReady, provider, llmStatus,
} from '../ai/engine.js';

const TABS = [
  { id: 'ask', label: 'Ask', icon: 'message' },
  { id: 'brief', label: 'Brief', icon: 'sun' },
  { id: 'decompose', label: 'Break down', icon: 'split' },
  { id: 'critique', label: 'Review plan', icon: 'shield' },
  { id: 'schedule', label: 'Time-block', icon: 'zap' },
  { id: 'extract', label: 'Extract', icon: 'file' },
  { id: 'review', label: 'Week', icon: 'award' },
];

export function openAI(tab = 'ask', ctx = {}) {
  state.ui.aiPanel = { tab, ctx, key: uid('ai') };
  emit();
}
export function closeAI() { state.ui.aiPanel = null; emit(); }

let node = null;
export function renderAI() {
  const p = state.ui.aiPanel;
  if (!p) { node?.remove(); node = null; return; }
  if (node && node.dataset.key === p.key && node.dataset.tab === p.tab) return;   // don't rebuild on every store tick
  node?.remove();

  node = el('div', { class: 'ai-panel', dataset: { key: p.key, tab: p.tab } });
  node.append(el('div', { class: 'ai-head' },
    el('span', { class: 'ttl' }, icon('assist'), 'Assist'),
    el('span', {
      class: 'ai-source',
      title: llmStatus.lastError ? `Last ${llmStatus.provider} call fell back to the on-device engine: ${llmStatus.lastError}` : '',
    }, llmStatus.lastError ? `on-device · ${llmStatus.provider} failed` : ({ shared: 'taskbook' }[provider()] || provider() || 'on-device')),
    el('span', { class: 'spacer' }),
    el('button', { class: 'iconbtn', title: 'Settings', onClick: () => import('./settings.js').then((m) => m.openSettings('ai')) }, icon('settings')),
    el('button', { class: 'iconbtn', title: 'Close', onClick: closeAI }, icon('x'))));

  const tabs = el('div', { class: 'ai-tabs' });
  for (const t of TABS) tabs.append(el('button', {
    class: 'ai-tab' + (t.id === p.tab ? ' on' : ''),
    onClick: () => { state.ui.aiPanel = { ...p, tab: t.id, key: uid('ai') }; emit(); },
  }, t.label));
  node.append(tabs);

  const body = el('div', { class: 'ai-body' });
  node.append(body);
  document.body.append(node);

  const render = { ask: renderChat, brief: viewBrief, decompose: viewDecompose, critique: viewCritique, schedule: viewSchedule, extract: viewExtract, review: viewReview }[p.tab];
  render?.(body, p.ctx);
}

const rerender = () => { state.ui.aiPanel = { ...state.ui.aiPanel, key: uid('ai') }; emit(); };

/* ================================================================
   Brief
   ================================================================ */
async function viewBrief(body, ctx) {
  body.append(spinner('Reading your day'));
  const plan = await dailyPlan();
  clear(body);

  body.append(el('div', { class: 'lead' },
    el('div', { class: 'c2h' }, icon('assist'), el('span', {}, new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }))),
    el('div', { class: 'c2b' }, md(plan.summary))));

  const capPct = Math.round((plan.load / Math.max(1, plan.cap)) * 100);
  body.append(el('div', { class: 'load-row' },
    el('span', { class: 'load-k' }, 'Load'),
    el('div', { class: 'grow' }, bar(capPct, capPct > 100 ? 'danger' : capPct > 80 ? 'warn' : 'ok')),
    el('span', { class: 'load-v' }, `${fmtDur(plan.load) || '0m'} / ${fmtDur(plan.cap)}`)));

  for (const s of plan.sections) {
    const card = el('div', { class: 'card2' },
      el('div', { class: 'c2h' },
        s.kind === 'warn' ? el('span', { class: 'sev high' }) : s.kind === 'picks' ? icon('target') : icon('compass'),
        el('span', {}, s.title)),
      s.body ? el('div', { class: 'c2b' }, md(s.body)) : null);
    for (const t of s.tasks || []) card.append(taskLine(t));
    if (s.kind === 'picks' && s.tasks?.length) {
      card.append(el('div', { class: 'c2f' },
        el('button', { class: 'btn sm assist', onClick: () => openAI('schedule', { taskIds: s.tasks.map((t) => t.id) }) }, icon('assist'), 'Time-block these')));
    }
    body.append(card);
  }

  const picks = nextUp({ limit: 1 })[0];
  if (picks) body.append(el('div', { class: 'card2' },
    el('div', { class: 'c2h' }, icon('play'), el('span', {}, 'Start with')),
    el('div', { class: 'c2b' }, el('strong', {}, picks.task.content),
      el('div', { class: 'muted small mt-4' }, picks.reasons.join(' · ') || 'Highest-ranked open task'),
      el('div', { class: 'c2f' },
        el('button', { class: 'btn sm ghost', onClick: () => openDetail(picks.task.id) }, 'Open'),
        el('button', { class: 'btn sm primary', onClick: () => { snapshot('complete'); import('../store.js').then((m) => { m.toggleTask(picks.task.id); rerender(); }); } }, icon('check'), 'Done')))));
}

function taskLine(t) {
  return el('div', { class: 'prop clickable', onClick: () => openDetail(t.id) },
    el('span', { class: 'dot lead-dot', style: { background: `var(--p${t.priority})` } }),
    el('div', { class: 'pb' }, el('div', { class: 'pt' }, t.content),
      el('div', { class: 'pm' },
        t.due?.date ? el('span', { class: t.due.date < today() ? 'critical' : '' }, fmtDate(t.due.date)) : null,
        t.duration ? el('span', {}, fmtDur(t.duration)) : null,
        el('span', {}, getProject(t.projectId)?.name || ''))));
}

/* ================================================================
   Break down
   ================================================================ */
async function viewDecompose(body, ctx) {
  const taskId = ctx.taskId;
  const projectId = ctx.projectId;

  if (!taskId && !projectId) {
    body.append(pickerPrompt('Which task should I break down?', (id) => openAI('decompose', { taskId: id })));
    return;
  }
  if (projectId && !taskId) return viewDecomposeProject(body, getProject(projectId));

  const task = getTask(taskId);
  if (!task) { body.append(el('div', { class: 'muted' }, 'That task no longer exists.')); return; }

  const gran = ctx.granularity || 'normal';
  body.append(spinner('Working out the steps'));
  const res = await decomposeTask(task, { granularity: gran });
  clear(body);

  body.append(el('div', { class: 'card2' },
    el('div', { class: 'c2h' }, icon('split'), el('span', {}, task.content), el('span', { class: 'badge' }, res.archetypeLabel)),
    el('div', { class: 'c2b' }, md(res.rationale))));

  body.append(el('div', { class: 'flex mb-12' },
    el('span', { class: 'muted small' }, 'Granularity'),
    segmented([{ label: 'Coarse', value: 'coarse' }, { label: 'Normal', value: 'normal' }, { label: 'Fine', value: 'fine' }], gran,
      (g) => openAI('decompose', { ...ctx, granularity: g })),
    el('span', { class: 'grow' }),
    el('span', { class: 'muted small' }, fmtDur(res.totalMin))));

  const rows = res.subtasks.map((s) => ({ ...s, on: true }));
  const list = el('div');
  const chain = { on: false };

  const draw = () => {
    list.replaceChildren(...rows.map((s, i) => {
      const inp = el('input', { class: 'pt', value: s.content, onInput: (e) => { s.content = e.target.value; } });
      inp.addEventListener('keydown', (e) => e.stopPropagation());
      return el('div', { class: 'prop' },
        el('input', { class: 'cbx', type: 'checkbox', checked: s.on, onChange: (e) => { s.on = e.target.checked; updateFoot(); } }),
        el('div', { class: 'pb' }, inp,
          el('div', { class: 'pm' },
            el('button', { class: 'chip', onClick: (e) => import('./pickers.js').then((m) => m.durationMenu(e.currentTarget, s.duration, (d) => { s.duration = d || 30; draw(); })) }, fmtDur(s.duration)),
            el('span', { class: 'chip' }, s.energy),
            s.note ? el('span', { class: 'note' }, s.note) : null)),
        el('button', { class: 'iconbtn', title: 'Remove', onClick: () => { rows.splice(i, 1); draw(); } }, icon('x')));
    }));
    updateFoot();
  };
  const foot = el('div', { class: 'c2f' });
  const updateFoot = () => {
    const n = rows.filter((r) => r.on).length;
    const mins = sum(rows.filter((r) => r.on).map((r) => r.duration));
    foot.replaceChildren(
      el('label', { class: 'flex small muted clickable' },
        el('input', { type: 'checkbox', checked: chain.on, onChange: (e) => { chain.on = e.target.checked; } }),
        'Chain them in order'),
      el('span', { class: 'grow' }),
      el('span', { class: 'muted small' }, `${n} steps · ${fmtDur(mins)}`),
      el('button', { class: 'btn sm ghost', onClick: () => openAI('decompose', { ...ctx, _r: Math.random() }) }, icon('refresh'), 'Redo'),
      el('button', { class: 'btn sm primary', disabled: !n, onClick: () => commit() }, icon('plus'), `Add ${n}`));
  };
  draw();
  body.append(list, foot);

  function commit() {
    const picked = rows.filter((r) => r.on);
    if (!picked.length) return;
    snapshot('add sub-tasks');
    let prev = null;
    const made = [];
    for (const [i, s] of picked.entries()) {
      const t = addTask({
        content: s.content, projectId: task.projectId, sectionId: task.sectionId, parentId: task.id,
        duration: s.duration, energy: s.energy, priority: task.priority === 1 ? 2 : task.priority,
        description: s.note || '', order: i,
        dependsOn: chain.on && prev ? [prev] : [],
        aiMeta: { generated: true, at: Date.now(), from: task.id },
      }, { silent: true });
      made.push(t); prev = t.id;
    }
    if (!task.duration) updateTask(task.id, { duration: sum(picked.map((p) => p.duration)) }, { silent: true });
    state.ui.expanded[task.id] = true;
    logActivity('ai', `Broke “${task.content}” into ${made.length} steps`);
    save(); emit();
    toastUndo(`Added ${made.length} sub-tasks`);
    openAI('schedule', { taskIds: made.map((m) => m.id) });
  }
}

async function viewDecomposeProject(body, project) {
  if (!project) { body.append(el('div', { class: 'muted' }, 'Project not found.')); return; }
  body.append(spinner('Structuring the project'));
  const res = await decomposeProject(project);
  clear(body);
  body.append(el('div', { class: 'card2' },
    el('div', { class: 'c2h' }, icon('layers'), el('span', {}, project.name)),
    el('div', { class: 'c2b' }, md(res.rationale))));

  const secs = res.sections.map((s) => ({ ...s, tasks: s.tasks.map((t) => ({ ...t, on: true })) }));
  const list = el('div');
  const draw = () => list.replaceChildren(...secs.map((s) => el('div', { class: 'mb-16' },
    el('div', { class: 'sec-head static mb-8' }, el('span', {}, s.name), el('span', { class: 'ct' }, String(s.tasks.length))),
    ...s.tasks.map((t, i) => el('div', { class: 'prop' },
      el('input', { class: 'cbx', type: 'checkbox', checked: t.on, onChange: (e) => { t.on = e.target.checked; draw(); } }),
      el('div', { class: 'pb' }, el('div', { class: 'pt' }, t.content),
        el('div', { class: 'pm' }, el('span', { class: 'chip' }, fmtDur(t.duration)), el('span', { class: 'chip' }, t.energy),
          t.note ? el('span', { class: 'note' }, t.note) : null)))))));
  draw();
  body.append(list);

  body.append(el('div', { class: 'c2f' }, el('span', { class: 'grow' }),
    el('button', { class: 'btn sm primary', onClick: async () => {
      const { addSection } = await import('../store.js');
      snapshot('build project plan');
      let n = 0;
      for (const s of secs) {
        const picked = s.tasks.filter((t) => t.on);
        if (!picked.length) continue;
        const existing = state.sections.find((x) => x.projectId === project.id && x.name.toLowerCase() === s.name.toLowerCase());
        const sec = existing || addSection(project.id, s.name);
        picked.forEach((t, i) => { addTask({ content: t.content, projectId: project.id, sectionId: sec.id, duration: t.duration, energy: t.energy, description: t.note || '', order: i, aiMeta: { generated: true, at: Date.now() } }, { silent: true }); n++; });
      }
      save(); emit(); toastUndo(`Added ${n} tasks across ${secs.length} phases`);
      openAI('critique', { projectId: project.id });
    } }, icon('plus'), 'Build this plan')));
}

/* ================================================================
   Review plan  (the flaw finder)
   ================================================================ */
async function viewCritique(body, ctx) {
  const project = ctx.projectId ? getProject(ctx.projectId) : null;
  body.append(spinner(project ? `Reviewing ${project.name}` : 'Reviewing everything open'));
  const res = await critique({ project });
  clear(body);

  body.append(el('div', { class: 'score' },
    ring(res.score, 62),
    el('div', { class: 'grow' },
      el('div', { class: 'score-title' }, project ? project.name : 'All open work'),
      el('div', { class: 'score-body' }, md(res.summary)))));

  if (!res.findings.length) {
    body.append(emptyState('shield', 'Nothing to flag', 'Capacity, dependencies, dates and wording all check out. Re-run after the next batch of changes.'));
    return;
  }

  const groups = [
    ['high', 'Will bite'], ['med', 'Worth fixing'], ['low', 'Minor'],
  ];
  const filterState = state.ui.critiqueFilter || 'all';
  body.append(el('div', { class: 'flex wrap' },
    ...[['all', 'All'], ['structure', 'Structure'], ['estimate', 'Estimates'], ['dependency', 'Dependencies'], ['scope', 'Scope'], ['reasoning', 'Reasoning'], ['risk', 'Risk']]
      .map(([v, label]) => {
        const n = v === 'all' ? res.findings.length : res.findings.filter((f) => f.category === v).length;
        if (!n) return null;
        return el('button', { class: 'btn sm' + (filterState === v ? ' ghost set' : ''), onClick: () => { state.ui.critiqueFilter = v; rerender(); } }, `${label} ${n}`);
      }).filter(Boolean)));

  const shown = res.findings.filter((f) => filterState === 'all' || f.category === filterState);
  for (const [sev, label] of groups) {
    const items = shown.filter((f) => f.severity === sev);
    if (!items.length) continue;
    body.append(el('div', { class: 'group-label' }, `${label} · ${items.length}`));
    for (const f of items) body.append(findingCard(f, project));
  }
}

function findingCard(f, project) {
  const card = el('div', { class: 'card2' },
    el('div', { class: 'c2h' },
      el('span', { class: 'sev ' + f.severity }),
      el('span', { class: 'grow' }, f.title),
      f.category === 'reasoning' ? el('span', { class: 'badge' }, 'reasoning') : null,
      f.fromLLM ? el('span', { class: 'badge assist' }, provider() || 'assist') : null),
    el('div', { class: 'c2b' }, md(f.why)));

  if (f.detail) card.append(el('div', { class: 'c2b detail-mono' }, f.detail));

  if (f.evidence?.length) {
    const ev = el('div', { class: 'mt-8' });
    for (const e of f.evidence) {
      ev.append(el('div', {
        class: 'act-item' + (e.taskId ? ' clickable' : ''),
        onClick: () => e.taskId && openDetail(e.taskId),
      }, el('span', { class: 'ad' }, icon('chevronRight')), el('span', {}, e.text)));
    }
    card.append(ev);
  }

  const foot = el('div', { class: 'c2f' });
  if (f.fix) foot.append(el('button', {
    class: 'btn sm assist', onClick: async () => {
      const r = applyFix(f.fix);
      if (r.ui) return handleUI(r, project);
      if (r.message) toastUndo(r.message);
      rerender();
    },
  }, icon('zap'), f.fix.label));
  foot.append(el('button', { class: 'btn sm ghost', onClick: () => { card.style.opacity = '.35'; card.querySelectorAll('button').forEach((b) => b.disabled = true); } }, 'Dismiss'));
  card.append(foot);
  return card;
}

function handleUI(r, project) {
  const { ui, payload } = r;
  if (ui === 'decompose') return openAI('decompose', { taskId: payload.taskId });
  if (ui === 'openTask') return openDetail(payload.taskId);
  if (ui === 'schedule') return openAI('schedule', { projectId: project?.id, plan: payload.plan });
  if (ui === 'refresh') return rerender();
  if (ui === 'rewrite') return rewriteModal(payload.items);
  if (ui === 'triage') return triageModal(payload);
  if (ui === 'review') return reviewModal(payload.taskIds);
}

/* ---- rewrite suggestions modal ---- */
function rewriteModal(items) {
  if (!items?.length) return;
  const rows = items.map((i) => ({ ...i, on: true }));
  const list = el('div');
  const draw = () => list.replaceChildren(...rows.map((r, i) => el('div', { class: 'prop' },
    el('input', { class: 'cbx', type: 'checkbox', checked: r.on, onChange: (e) => { r.on = e.target.checked; } }),
    el('div', { class: 'pb' },
      el('div', { class: 'muted small strike' }, r.original),
      el('input', { class: 'pt mt-4', value: r.suggestion, onInput: (e) => { r.suggestion = e.target.value; } }),
      el('div', { class: 'pm' }, r.why)))));
  draw();
  const m = modal({
    title: 'Suggested rewrites', icon: 'edit', wide: true, body: list,
    footer: [
      el('button', { class: 'btn ghost', onClick: () => m.close() }, 'Cancel'),
      el('button', { class: 'btn primary', onClick: () => {
        snapshot('rewrite tasks');
        let n = 0;
        rows.filter((r) => r.on).forEach((r) => { updateTask(r.taskId, { content: r.suggestion }, { silent: true }); n++; });
        save(); emit(); m.close(); toastUndo(`Rewrote ${n} tasks`); rerender();
      } }, 'Apply'),
    ],
  });
}

/* ---- triage modal: what to cut when over capacity ---- */
function triageModal(payload) {
  const tasks = sortBy((payload.taskIds || []).map(getTask).filter(Boolean), (t) => t.priority * 1000 - (t.duration || 0));
  let need = payload.overBy || 0;
  const rows = tasks.map((t) => ({ t, action: 'keep' }));
  // pre-select the cheapest way to close the gap: lowest priority, biggest tasks first
  let acc = 0;
  for (const r of rows) { if (acc >= need) break; if (r.t.priority >= 3) { r.action = 'defer'; acc += r.t.duration || 30; } }

  const list = el('div');
  const summary = el('div', { class: 'c2b' });
  const draw = () => {
    const freed = sum(rows.filter((r) => r.action !== 'keep').map((r) => r.t.duration || 30));
    summary.replaceChildren(md(`Need to free **${fmtDur(need)}**. Currently freeing **${fmtDur(freed)}**${freed >= need ? ' — that closes the gap.' : ` — still ${fmtDur(need - freed)} short.`}`));
    list.replaceChildren(...rows.map((r) => el('div', { class: 'prop' },
      el('div', { class: 'pb' },
        el('div', { class: 'pt' }, r.t.content),
        el('div', { class: 'pm' }, el('span', { class: 'chip' }, 'P' + r.t.priority), el('span', { class: 'chip' }, fmtDur(r.t.duration || 30)),
          el('span', {}, getProject(r.t.projectId)?.name || ''))),
      el('div', { class: 'seg-inline' },
        ...[['keep', 'Keep'], ['defer', 'Defer'], ['drop', 'Drop']].map(([v, label]) => el('button', {
          class: 'btn sm' + (r.action === v ? ' primary' : ' ghost'),
          onClick: () => { r.action = v; draw(); },
        }, label))))));
  };
  draw();
  const m = modal({
    title: 'Cut the plan to fit', icon: 'scale', wide: true,
    body: el('div', {}, el('div', { class: 'card2' }, summary), list),
    footer: [
      el('button', { class: 'btn ghost', onClick: () => m.close() }, 'Cancel'),
      el('button', { class: 'btn primary', onClick: async () => {
        snapshot('triage plan');
        let deferred = 0, dropped = 0;
        for (const r of rows) {
          if (r.action === 'defer') { updateTask(r.t.id, { due: { ...(r.t.due || {}), date: addDays(r.t.due?.date || today(), 14) } }, { silent: true }); deferred++; }
          if (r.action === 'drop') { deleteTask(r.t.id); dropped++; }
        }
        save(); emit(); m.close();
        toastUndo(`${deferred} deferred, ${dropped} dropped`); rerender();
      } }, 'Apply'),
    ],
  });
}

function reviewModal(taskIds) {
  const tasks = (taskIds || []).map(getTask).filter(Boolean);
  const rows = tasks.map((t) => ({ t, action: 'keep' }));
  const list = el('div');
  const draw = () => list.replaceChildren(...rows.map((r) => el('div', { class: 'prop' },
    el('div', { class: 'pb' }, el('div', { class: 'pt' }, r.t.content),
      el('div', { class: 'pm' }, el('span', {}, `open ${Math.floor((Date.now() - r.t.createdAt) / 864e5)} days`), el('span', {}, getProject(r.t.projectId)?.name || ''))),
    el('div', { class: 'seg-inline' },
      ...[['keep', 'Keep'], ['schedule', 'Do this week'], ['drop', 'Delete']].map(([v, label]) => el('button', {
        class: 'btn sm' + (r.action === v ? ' primary' : ' ghost'), onClick: () => { r.action = v; draw(); },
      }, label))))));
  draw();
  const m = modal({
    title: 'Stale task review', icon: 'history', wide: true,
    body: el('div', {}, el('div', { class: 'card2' }, el('div', { class: 'c2b' }, 'Each of these has been open for over three weeks with no date. Deciding now costs less than re-reading them at every review.')), list),
    footer: [el('button', { class: 'btn ghost', onClick: () => m.close() }, 'Later'),
      el('button', { class: 'btn primary', onClick: () => {
        snapshot('stale review');
        let i = 0;
        for (const r of rows) {
          if (r.action === 'schedule') { updateTask(r.t.id, { due: { date: addDays(today(), (i++ % 5) + 1) } }, { silent: true }); }
          if (r.action === 'drop') deleteTask(r.t.id);
        }
        save(); emit(); m.close(); toastUndo('Reviewed'); rerender();
      } }, 'Apply')],
  });
}

/* ================================================================
   Time-block
   ================================================================ */
async function viewSchedule(body, ctx) {
  let tasks;
  if (ctx.taskIds) tasks = ctx.taskIds.map(getTask).filter(Boolean);
  else if (ctx.projectId) tasks = projectFamilyTasks(ctx.projectId);
  else tasks = state.tasks.filter((t) => !t.completed && !childrenOf(t.id).some((c) => !c.completed) && (!t.timeBlock || !t.timeBlock.length));

  tasks = tasks.filter((t) => !t.completed);
  if (!tasks.length) { body.append(emptyState('zap', 'Nothing to place', 'Everything in scope already has time blocked against it.')); return; }

  body.append(spinner(`Fitting ${tasks.length} tasks into your calendar`));
  const days = ctx.days || 14;
  const plan = ctx.plan || planSchedule(tasks, { days });
  clear(body);

  body.append(el('div', { class: 'card2' },
    el('div', { class: 'c2h' }, icon('zap'), el('span', {}, 'Proposed schedule')),
    el('div', { class: 'c2b' }, md(explainPlan(plan)))));

  const byDay = plan.byDay;
  const dayKeys = Object.keys(byDay).sort();
  const drop = new Set();

  const list = el('div');
  const draw = () => {
    list.replaceChildren(...dayKeys.map((d) => {
      const blocks = byDay[d].filter((b) => !drop.has(b.taskId));
      if (!blocks.length) return el('span');
      return el('div', { class: 'mb-16' },
        el('div', { class: 'sec-head static mb-8' },
          el('span', {}, fmtDate(d)), el('span', { class: 'ct' }, fmtDur(sum(blocks.map((b) => b.minutes)))),
          el('span', { class: 'spacer' }),
          el('span', { class: 'ct' }, `${blocks.length} block${blocks.length > 1 ? 's' : ''}`)),
        ...blocks.map((b) => el('div', { class: 'prop' },
          el('span', { class: 'dot lead-dot', style: { background: `var(--p${b.task.priority})` } }),
          el('div', { class: 'pb' },
            el('div', { class: 'pt' }, b.task.content, b.sessions > 1 ? el('span', { class: 'muted small' }, `  (session ${b.session}/${b.sessions})`) : null),
            el('div', { class: 'pm' },
              el('span', { class: 'chip' }, `${fmtTime(b.start.slice(11))}–${fmtTime(b.end.slice(11))}`),
              el('span', { class: 'chip' }, b.energy),
              el('span', {}, getProject(b.task.projectId)?.name || ''))),
          el('button', { class: 'iconbtn', title: 'Skip this task', onClick: () => { drop.add(b.taskId); draw(); } }, icon('x')))));
    }));
  };
  draw();
  body.append(list);

  if (plan.unplaced.length) {
    body.append(el('div', { class: 'card2' },
      el('div', { class: 'c2h' }, el('span', { class: 'sev med' }), el('span', {}, `${plan.unplaced.length} could not be placed`)),
      el('div', { class: 'c2b' }, 'The calendar ran out before these did. Cutting scope, extending the window or raising your daily capacity are the three levers.'),
      ...plan.unplaced.slice(0, 6).map((u) => el('div', { class: 'act-item' },
        el('span', { class: 'ad' }, icon('alert')),
        el('span', {}, el('strong', {}, u.task.content), ' — ', u.reason)))));
  }

  body.append(el('div', { class: 'c2f' },
    el('span', { class: 'grow' }),
    el('button', { class: 'btn sm ghost', onClick: () => openAI('schedule', { ...ctx, plan: null, _r: Math.random() }) }, icon('refresh'), 'Replan'),
    el('button', { class: 'btn sm primary', onClick: () => {
      snapshot('apply schedule');
      const filtered = { ...plan, blocks: plan.blocks.filter((b) => !drop.has(b.taskId)) };
      const n = applyPlan(filtered);
      save(); emit();
      toastUndo(`Time-blocked ${n} tasks`);
      state.ui.view = { type: 'upcoming' }; state.ui.calRange = 'week'; closeAI(); emit();
    } }, icon('check'), 'Apply to calendar')));
}

/* ================================================================
   Extract from notes
   ================================================================ */
function viewExtract(body, ctx) {
  const ta = el('textarea', {
    class: 'inp', rows: 8, spellcheck: 'false',
    placeholder: 'Paste meeting notes, an email, a brain-dump…\n\nExample:\n- Dana needs the Q3 numbers by Friday\n- We should call the vendor about pricing\n- Ship the onboarding fix next week, urgent',
  });
  ta.addEventListener('keydown', (e) => e.stopPropagation());
  const out = el('div');
  let projectId = ctx.projectId || inbox()?.id;

  body.append(
    el('div', { class: 'card2' }, el('div', { class: 'c2b' }, 'Paste anything. Only actual commitments come back as tasks — context, decisions and discussion are left behind. Dates and urgency are read from the wording.')),
    ta,
    el('div', { class: 'c2f' },
      el('button', { class: 'btn sm ghost', onClick: (e) => import('./pickers.js').then((m) => m.projectMenu(e.currentTarget, projectId, (pid) => { projectId = pid; e.target.closest('button').lastChild.textContent = getProject(pid)?.name || 'Inbox'; })) },
        icon('hash'), el('span', {}, getProject(projectId)?.name || 'Inbox')),
      el('span', { class: 'grow' }),
      el('button', { class: 'btn sm primary', onClick: run }, icon('assist'), 'Extract tasks')),
    out);

  async function run() {
    if (!ta.value.trim()) return;
    clear(out); out.append(spinner('Reading'));
    const res = await extractTasks(ta.value, { projectId });
    clear(out);
    if (!res.tasks.length) { out.append(el('div', { class: 'muted small pad-y-12' }, 'Nothing in there reads as a commitment. Bullet points and phrases like “need to”, “send”, “by Friday” give it the most to work with.')); return; }
    const rows = res.tasks.map((t) => ({ ...t, on: t.confidence !== 'low' }));
    const list = el('div');
    const draw = () => list.replaceChildren(...rows.map((r, i) => {
      const inp = el('input', { class: 'pt', value: r.content, onInput: (e) => { r.content = e.target.value; } });
      inp.addEventListener('keydown', (e) => e.stopPropagation());
      return el('div', { class: 'prop' },
        el('input', { class: 'cbx', type: 'checkbox', checked: r.on, onChange: (e) => { r.on = e.target.checked; } }),
        el('div', { class: 'pb' }, inp,
          el('div', { class: 'pm' },
            r.due?.date ? el('span', { class: 'chip' }, fmtDate(r.due.date)) : null,
            r.priority < 4 ? el('span', { class: 'chip' }, 'P' + r.priority) : null,
            r.duration ? el('span', { class: 'chip' }, fmtDur(r.duration)) : null,
            ...(r.labels || []).map((l) => el('span', { class: 'chip lab' }, '@' + l)),
            r.confidence === 'low' ? el('span', { class: 'strong' }, 'unsure') : null)),
        el('button', { class: 'iconbtn', onClick: () => { rows.splice(i, 1); draw(); } }, icon('x')));
    }));
    draw();
    out.append(el('div', { class: 'muted small mt-16 mb-8' }, `Found ${rows.length}`), list,
      el('div', { class: 'c2f' }, el('span', { class: 'grow' }),
        el('button', { class: 'btn sm primary', onClick: () => {
          snapshot('extract tasks');
          const picked = rows.filter((r) => r.on);
          picked.forEach((r) => addTask({
            content: r.content, projectId, due: r.due, priority: r.priority, duration: r.duration,
            labels: r.labels || [], energy: r.energy || null, aiMeta: { generated: true, at: Date.now() },
          }, { silent: true }));
          save(); emit(); toastUndo(`Added ${picked.length} tasks`);
          ta.value = ''; clear(out);
        } }, icon('plus'), 'Add selected')));
  }
}

/* ================================================================
   Weekly review
   ================================================================ */
function viewReview(body) {
  const r = weeklyReview();
  body.append(el('div', { class: 'card2' },
    el('div', { class: 'c2h' }, icon('award'), el('span', {}, `${fmtDate(r.start, { weekday: false })} – ${fmtDate(r.end, { weekday: false })}`)),
    el('div', { class: 'c2b' }, `${r.done.length} completed · ${r.created.length} added · ${r.slipped.length} slipped · ${fmtDur(r.doneMin)} of estimated work · ${r.karma.streak}-day streak`)));

  for (const o of r.observations) {
    body.append(el('div', { class: 'card2' },
      el('div', { class: 'c2h' }, el('span', { class: 'sev ' + (o.tone === 'warn' ? 'med' : 'low') }), el('span', { class: 'grow' }, o.tone === 'warn' ? 'Worth noticing' : 'Pattern')),
      el('div', { class: 'c2b' }, md(o.text))));
  }

  if (r.slipped.length) {
    body.append(el('div', { class: 'card2' },
      el('div', { class: 'c2h' }, icon('history'), el('span', {}, 'Slipped this week')),
      ...r.slipped.slice(0, 8).map(taskLine),
      el('div', { class: 'c2f' },
        el('button', { class: 'btn sm ghost', onClick: () => {
          snapshot('reschedule slipped');
          r.slipped.forEach((t) => updateTask(t.id, { due: { ...(t.due || {}), date: today() } }, { silent: true }));
          save(); emit(); toastUndo(`Moved ${r.slipped.length} to today`); rerender();
        } }, 'Move all to today'),
        el('button', { class: 'btn sm assist', onClick: () => openAI('schedule', { taskIds: r.slipped.map((t) => t.id) }) }, icon('assist'), 'Re-plan them'))));
  }

  if (r.stale.length) {
    body.append(el('div', { class: 'card2' },
      el('div', { class: 'c2h' }, el('span', { class: 'sev low' }), el('span', {}, `${r.stale.length} stale tasks`)),
      el('div', { class: 'c2b' }, 'Open more than three weeks with no date.'),
      el('div', { class: 'c2f' }, el('button', { class: 'btn sm primary', onClick: () => reviewModal(r.stale.map((t) => t.id)) }, 'Review them'))));
  }
}

/* ---------------- helpers ---------------- */
function pickerPrompt(title, onPick) {
  const wrap = el('div', {}, el('div', { class: 'muted small mb-8' }, title));
  const search = el('input', { class: 'inp', placeholder: 'Search tasks' });
  search.addEventListener('keydown', (e) => e.stopPropagation());
  const list = el('div', { class: 'mt-8' });
  const draw = () => {
    const q = search.value.toLowerCase();
    const pool = state.tasks.filter((t) => !t.completed && (!q || t.content.toLowerCase().includes(q)));
    list.replaceChildren(...sortBy(pool, (t) => -(t.duration || 0)).slice(0, 12).map((t) => el('div', {
      class: 'prop clickable', onClick: () => onPick(t.id),
    }, el('div', { class: 'pb' }, el('div', { class: 'pt' }, t.content),
      el('div', { class: 'pm' }, t.duration ? el('span', { class: 'chip' }, fmtDur(t.duration)) : null, el('span', {}, getProject(t.projectId)?.name || ''))))));
  };
  search.addEventListener('input', draw); draw();
  wrap.append(search, list);
  return wrap;
}
