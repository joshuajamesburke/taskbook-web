/* ---------------------------------------------------------------
   task.js — the task row: checkbox, metadata, drag handle, menu.
   Shared by the list and (in card form) the board.
   --------------------------------------------------------------- */
import { el, icon, colorOf, fmtDate, fmtDur, fmtTime, today, dayDiff, sortBy, addDays } from '../util.js';
import {
  state, getTask, getProject, getSection, getLabel, childrenOf, toggleTask, updateTask,
  deleteTask, addTask, blockers, isBlocked, dependents, snapshot, save, emit, moveTask,
} from '../store.js';
import { menu, toast, toastUndo, confirmDialog } from './shell.js';
import { datePickerMenu, priorityMenu, labelMenu, projectMenu, durationMenu, energyMenu, dependencyMenu } from './pickers.js';
import { addRow } from './composer.js';
import { openDetail } from './detail.js';
import { openAI } from './aipanel.js';

export function taskRow(t, opts = {}) {
  const kids = sortBy(childrenOf(t.id), (x) => x.order);
  const openKids = kids.filter((k) => !k.completed).length;
  const expanded = state.ui.expanded[t.id] ?? (opts.expandDefault || false);
  const blocked = isBlocked(t);

  const check = el('button', {
    class: `check p${t.priority}` + (t.completed ? ' on' : ''),
    title: t.completed ? 'Reopen' : 'Complete (or press E)',
    onClick: (e) => {
      e.stopPropagation();
      snapshot(t.completed ? 'reopen task' : 'complete task');
      const wasDone = t.completed;
      toggleTask(t.id);
      if (!wasDone) toastUndo(t.due?.recurring ? `Completed — next up ${fmtDate(getTask(t.id)?.due?.date)}` : `Completed “${trunc(t.content)}”`);
    },
  }, icon('check'));

  const title = el('div', { class: 't-title', onClick: () => openDetail(t.id) }, t.content);

  const meta = el('div', { class: 't-meta' });
  // colour no longer carries priority, so name it
  if (t.priority < 4) meta.append(el('span', { class: `mi prio p${t.priority}`, title: `Priority ${t.priority}` }, 'P' + t.priority));
  if (t.due?.date) {
    const diff = dayDiff(t.due.date, today());
    const cls = diff < 0 ? 'overdue' : diff === 0 ? 'today' : diff <= 2 ? 'soon' : '';
    meta.append(el('button', {
      class: 'mi due ' + cls, title: 'Change date',
      onClick: (e) => { e.stopPropagation(); datePickerMenu(e.currentTarget, t.due, (d) => { snapshot('change date'); updateTask(t.id, { due: d }); }); },
    }, icon(t.due.recurring ? 'repeat' : 'calendar'),
      el('span', {}, fmtDate(t.due.date) + (t.due.time ? ', ' + fmtTime(t.due.time) : ''))));
  }
  if (t.deadline) meta.append(el('span', { class: 'mi strong', title: 'Hard deadline' }, icon('target'), el('span', {}, fmtDate(t.deadline))));
  if (t.duration) meta.append(el('span', { class: 'mi', title: 'Estimate' }, icon('clock'), el('span', {}, fmtDur(t.duration))));
  if ((t.timeBlock || []).length) {
    const b = t.timeBlock[0];
    meta.append(el('span', { class: 'mi accent', title: `Time-blocked${t.timeBlock.length > 1 ? ` — ${t.timeBlock.length} sessions` : ''}` },
      icon('zap'), el('span', {}, `${fmtDate(b.start.slice(0, 10), { weekday: false })} ${fmtTime(b.start.slice(11))}${t.timeBlock.length > 1 ? ` +${t.timeBlock.length - 1}` : ''}`)));
  }
  if (kids.length) meta.append(el('button', {
    class: 'subcount', title: 'Show sub-tasks',
    onClick: (e) => { e.stopPropagation(); state.ui.expanded[t.id] = !expanded; save(); emit(); },
  }, icon(expanded ? 'chevronDown' : 'chevronRight'), el('span', {}, `${kids.length - openKids}/${kids.length}`)));
  if (blocked) meta.append(el('span', { class: 'dep-warn', title: blockers(t).map((b) => b.content).join('\n') },
    icon('link'), el('span', {}, `waiting on ${blockers(t).length}`)));
  else if (dependents(t.id).length) meta.append(el('span', { class: 'mi', title: dependents(t.id).map((d) => d.content).join('\n') },
    icon('gitBranch'), el('span', {}, `blocks ${dependents(t.id).length}`)));
  for (const name of t.labels || []) {
    meta.append(el('button', {
      class: 'chip lab',
      onClick: (e) => { e.stopPropagation(); state.ui.view = { type: 'label', id: name }; emit(); },
    }, '@' + name));
  }
  if (t.energy) meta.append(el('span', { class: 'chip', title: 'Energy type' }, t.energy));
  if (t.aiMeta?.generated) meta.append(el('span', { class: 'chip assist', title: 'Created by Assist' }, icon('assist'), 'assist'));
  if ((t.comments || []).length) meta.append(el('span', { class: 'mi' }, icon('message'), el('span', {}, String(t.comments.length))));
  if (opts.showProject !== false) {
    const p = getProject(t.projectId), s = getSection(t.sectionId);
    if (p) meta.append(el('button', {
      class: 'mi proj',
      onClick: (e) => { e.stopPropagation(); state.ui.view = { type: 'project', id: p.id }; emit(); },
    }, el('span', { class: 'dot sm', style: { background: colorOf(p.color) } }),
      el('span', {}, p.name + (s ? ' / ' + s.name : ''))));
  }

  const actions = el('div', { class: 't-actions' },
    iconBtn('assist', 'Break this down', (e) => { e.stopPropagation(); openAI('decompose', { taskId: t.id }); }),
    iconBtn('calendar', 'Schedule', (e) => { e.stopPropagation(); datePickerMenu(e.currentTarget, t.due, (d) => { snapshot('change date'); updateTask(t.id, { due: d }); }); }),
    iconBtn('more', 'More', (e) => { e.stopPropagation(); taskMenu(e.currentTarget, t); }),
  );

  const row = el('div', {
    class: 'task' + (t.completed ? ' done' : '') + (blocked ? ' blocked' : '') + (state.ui.selectedTask === t.id ? ' sel' : ''),
    dataset: { id: t.id }, draggable: 'true', tabIndex: 0,
  },
    el('span', { class: 'grip' }, icon('grip')),
    check,
    el('div', { class: 't-body' }, title,
      t.description ? el('div', { class: 't-desc' }, t.description) : null,
      meta.childElementCount ? meta : null),
    actions);

  row.addEventListener('contextmenu', (e) => { e.preventDefault(); taskMenu(e, t); });
  wireDrag(row, t);

  if (!kids.length || !expanded) return row;
  const sub = el('div', { class: 'subwrap' });
  for (const k of kids) if (!k.completed || state.settings.showCompleted) sub.append(taskRow(k, { ...opts, showProject: false }));
  sub.append(addRow({ projectId: t.projectId, parentId: t.id, sectionId: t.sectionId }, 'Add sub-task'));
  return el('div', {}, row, sub);
}

const iconBtn = (name, title, onClick) => el('button', { class: 'iconbtn', title, onClick }, icon(name));
const trunc = (s, n = 34) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/* ------------------------------ menu ------------------------------ */
export function taskMenu(anchor, t) {
  return menu(anchor, [
    { label: 'Open', icon: 'eye', right: 'Enter', onClick: () => openDetail(t.id) },
    { label: 'Edit title', icon: 'edit', onClick: () => openDetail(t.id, { editTitle: true }) },
    { sep: true },
    { label: 'Break into steps', icon: 'assist', onClick: () => openAI('decompose', { taskId: t.id }) },
    { label: 'Estimate & time-block', icon: 'zap', onClick: () => openAI('schedule', { taskIds: [t.id] }) },
    { sep: true },
    { label: 'Due date', icon: 'calendar', right: 'T', onClick: (e) => datePickerMenu(anchor, t.due, (d) => { snapshot('change date'); updateTask(t.id, { due: d }); }) },
    { label: 'Deadline', icon: 'target', onClick: (e) => datePickerMenu(anchor, t.deadline ? { date: t.deadline } : null, (d) => { snapshot('set deadline'); updateTask(t.id, { deadline: d?.date || null }); }) },
    { label: 'Priority', icon: 'flag', right: 'P' + t.priority, onClick: () => priorityMenu(anchor, t.priority, (p) => { snapshot('change priority'); updateTask(t.id, { priority: p }); }) },
    { label: 'Labels', icon: 'tag', right: 'L', onClick: () => labelMenu(anchor, t.labels, (ls) => { snapshot('change labels'); updateTask(t.id, { labels: ls }); }) },
    { label: 'Estimate', icon: 'clock', right: t.duration ? fmtDur(t.duration) : '', onClick: () => durationMenu(anchor, t.duration, (d) => { snapshot('set estimate'); updateTask(t.id, { duration: d }); }) },
    { label: 'Energy', icon: 'brain', right: t.energy || '', onClick: () => energyMenu(anchor, t.energy, (v) => { snapshot('set energy'); updateTask(t.id, { energy: v }); }) },
    { label: 'Waits on…', icon: 'link', right: (t.dependsOn || []).length ? String(t.dependsOn.length) : '', onClick: () => dependencyMenu(anchor, t, (ids) => { snapshot('change dependencies'); updateTask(t.id, { dependsOn: ids }); }) },
    { sep: true },
    { label: 'Move to project', icon: 'hash', onClick: () => projectMenu(anchor, t.projectId, (pid, sid) => { snapshot('move task'); moveTask(t.id, { projectId: pid, sectionId: sid }); }) },
    { label: 'Add sub-task', icon: 'layers', onClick: () => { state.ui.expanded[t.id] = true; const n = addTask({ projectId: t.projectId, parentId: t.id, content: 'New sub-task' }); openDetail(n.id, { editTitle: true }); } },
    { label: 'Duplicate', icon: 'copy', onClick: () => { snapshot('duplicate'); const c = { ...t, id: undefined, completed: false, completedAt: null, createdAt: Date.now(), timeBlock: [], comments: [] }; delete c.id; delete c.todoist; delete c.gcal; addTask(c); toast('Duplicated'); } },
    { sep: true },
    { label: 'Postpone to tomorrow', icon: 'chevronRight', onClick: () => { snapshot('postpone'); updateTask(t.id, { due: { ...(t.due || {}), date: addDays(t.due?.date || today(), 1) } }); toastUndo('Moved to tomorrow'); } },
    { label: 'Delete', icon: 'trash', danger: true, right: '⌫', onClick: async () => {
      const kids = childrenOf(t.id).length;
      if (kids && !(await confirmDialog({ title: 'Delete task?', message: `“${t.content}” has ${kids} sub-task${kids > 1 ? 's' : ''}, which will be deleted too.`, confirmLabel: 'Delete', danger: true }))) return;
      snapshot('delete task'); deleteTask(t.id); toastUndo('Task deleted');
    } },
  ]);
}

/* ------------------------------ drag & drop ------------------------------ */
let dragId = null;
export function wireDrag(node, t) {
  node.addEventListener('dragstart', (e) => {
    dragId = t.id; node.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', t.id);
  });
  node.addEventListener('dragend', () => { dragId = null; node.classList.remove('dragging'); document.querySelectorAll('.drop-above,.drop-below,.drop-target').forEach((n) => n.classList.remove('drop-above', 'drop-below', 'drop-target')); });
  node.addEventListener('dragover', (e) => {
    if (!dragId || dragId === t.id) return;
    e.preventDefault();
    const r = node.getBoundingClientRect();
    const above = e.clientY < r.top + r.height / 2;
    node.classList.toggle('drop-above', above); node.classList.toggle('drop-below', !above);
  });
  node.addEventListener('dragleave', () => node.classList.remove('drop-above', 'drop-below'));
  node.addEventListener('drop', (e) => {
    e.preventDefault(); e.stopPropagation();
    const above = node.classList.contains('drop-above');
    node.classList.remove('drop-above', 'drop-below');
    if (!dragId || dragId === t.id) return;
    snapshot('reorder');
    moveTask(dragId, { projectId: t.projectId, sectionId: t.sectionId, parentId: t.parentId, ...(above ? { beforeId: t.id } : { afterId: t.id }) });
  });
}
export const getDragId = () => dragId;

/* ------------------------------ board card ------------------------------ */
export function taskCard(t) {
  const kids = childrenOf(t.id);
  const card = el('div', { class: 'card', dataset: { id: t.id }, draggable: 'true', onClick: () => openDetail(t.id) },
    el('div', { class: 'ct-row' },
      el('button', {
        class: `check p${t.priority}` + (t.completed ? ' on' : ''),
        onClick: (e) => { e.stopPropagation(); snapshot('complete task'); toggleTask(t.id); toastUndo('Completed'); },
      }, icon('check')),
      el('div', { class: 'grow' },
        el('div', { class: 'card-title' }, t.content),
        t.description ? el('div', { class: 't-desc' }, t.description) : null)),
  );
  const meta = el('div', { class: 't-meta' });
  if (t.due?.date) {
    const diff = dayDiff(t.due.date, today());
    meta.append(el('span', { class: 'mi due ' + (diff < 0 ? 'overdue' : diff === 0 ? 'today' : '') }, icon('calendar'), el('span', {}, fmtDate(t.due.date, { weekday: false }))));
  }
  if (t.duration) meta.append(el('span', { class: 'mi' }, icon('clock'), el('span', {}, fmtDur(t.duration))));
  if (kids.length) meta.append(el('span', { class: 'mi' }, icon('layers'), el('span', {}, `${kids.filter((k) => k.completed).length}/${kids.length}`)));
  if (isBlocked(t)) meta.append(el('span', { class: 'dep-warn' }, icon('link'), el('span', {}, 'blocked')));
  (t.labels || []).forEach((n) => meta.append(el('span', { class: 'chip lab' }, '@' + n)));
  if (meta.childElementCount) card.append(meta);
  card.addEventListener('contextmenu', (e) => { e.preventDefault(); taskMenu(e, t); });
  card.addEventListener('dragstart', (e) => { dragId = t.id; card.classList.add('dragging'); e.dataTransfer.setData('text/plain', t.id); });
  card.addEventListener('dragend', () => { dragId = null; card.classList.remove('dragging'); });
  return card;
}
