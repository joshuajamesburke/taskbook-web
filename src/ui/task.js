/* ---------------------------------------------------------------
   task.js — the task row: checkbox, metadata, drag handle, menu.
   Shared by the list and (in card form) the board.
   --------------------------------------------------------------- */
import { el, icon, colorOf, fmtDate, fmtDur, fmtTime, today, dayDiff, sortBy, addDays } from '../util.js';
import {
  state, getTask, getProject, getSection, getLabel, childrenOf, toggleTask, updateTask,
  deleteTask, addTask, blockers, isBlocked, dependents, snapshot, save, emit, flush, moveTask,
} from '../store.js';
import { flip, reduced } from './motion.js';
import { menu, toast, toastUndo, confirmDialog } from './shell.js';
import { datePickerMenu, priorityMenu, labelMenu, projectMenu, durationMenu, energyMenu, dependencyMenu } from './pickers.js';
import { addRow } from './composer.js';
import { openDetail } from './detail.js';
import { openAI } from './aipanel.js';
import { maybeAskActual } from './nudge.js';

export function taskRow(t, opts = {}) {
  const kids = sortBy(childrenOf(t.id), (x) => x.order);
  const openKids = kids.filter((k) => !k.completed).length;
  const expanded = state.ui.expanded[t.id] ?? (opts.expandDefault || false);
  const blocked = isBlocked(t);

  const pendingDone = pending.has(t.id);
  const check = el('button', {
    class: `check p${t.priority}` + (t.completed || pendingDone ? ' on' : ''), dataset: { check: t.id },
    title: (t.completed ? 'Reopen' : 'Complete (or press E)') + (t.priority < 4 ? ` — priority ${t.priority}` : ''),
    'aria-label': t.completed ? 'Reopen task' : 'Complete task',
    onClick: (e) => { e.stopPropagation(); completeTask(t.id); },
  }, icon('check'));

  const title = el('div', { class: 't-title' }, t.content);

  const meta = el('div', { class: 't-meta' });
  if (t.due?.date) {
    const diff = dayDiff(t.due.date, today());
    const cls = diff < 0 ? 'overdue' : diff === 0 ? 'today' : diff <= 2 ? 'soon' : '';
    meta.append(el('button', {
      class: 'mi due ' + cls, title: 'Change date',
      onClick: (e) => { e.stopPropagation(); datePickerMenu(e.currentTarget, t.due, (d) => { snapshot('change date'); updateTask(t.id, { due: d }); }); },
    }, t.due.recurring ? icon('repeat') : null,
      el('span', {}, fmtDate(t.due.date) + (t.due.time ? ', ' + fmtTime(t.due.time) : ''))));
  }
  if (t.duration) meta.append(el('span', { class: 'mi', title: 'Estimate' }, fmtDur(t.duration)));
  if (t.deadline) meta.append(el('span', { class: 'mi deadline', title: 'Hard deadline' }, 'Due ' + fmtDate(t.deadline)));
  if ((t.timeBlock || []).length) {
    const b = t.timeBlock[0];
    meta.append(el('span', { class: 'mi accent', title: `Time-blocked${t.timeBlock.length > 1 ? ` — ${t.timeBlock.length} sessions` : ''}` },
      icon('zap'), el('span', {}, `${fmtDate(b.start.slice(0, 10), { weekday: false })} ${fmtTime(b.start.slice(11))}${t.timeBlock.length > 1 ? ` +${t.timeBlock.length - 1}` : ''}`)));
  }
  if (kids.length) meta.append(el('button', {
    class: 'subcount', title: expanded ? 'Hide sub-tasks' : 'Show sub-tasks', 'aria-expanded': String(expanded),
    onClick: (e) => { e.stopPropagation(); flip(() => { state.ui.expanded[t.id] = !expanded; save(); flush(); }); },
  }, icon(expanded ? 'chevronDown' : 'chevronRight'), el('span', {}, `${kids.length - openKids}/${kids.length} subtasks`)));
  if (blocked) meta.append(el('span', { class: 'dep-warn', title: blockers(t).map((b) => b.content).join('\n') },
    icon('link'), el('span', {}, `waiting on ${blockers(t).length}`)));
  else if (dependents(t.id).length) meta.append(el('span', { class: 'mi', title: dependents(t.id).map((d) => d.content).join('\n') },
    icon('gitBranch'), el('span', {}, `blocks ${dependents(t.id).length}`)));
  const src = sourceLink(t);
  if (src) meta.append(el('a', { class: 'mi src', href: src.href, target: '_blank', rel: 'noopener', title: src.title }, icon(src.icon), el('span', {}, src.label)));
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
    opts.breakdown === false ? null : el('button', {
      class: 'btn sm assist', title: 'Break this task into steps',
      onClick: (e) => { e.stopPropagation(); openAI('breakdown', { taskId: t.id }); },
    }, icon('breakdown'), 'Break down'),
    iconBtn('calendar', 'Schedule', (e) => { e.stopPropagation(); datePickerMenu(e.currentTarget, t.due, (d) => { snapshot('change date'); updateTask(t.id, { due: d }); }); }),
    iconBtn('more', 'More', (e) => { e.stopPropagation(); taskMenu(e.currentTarget, t); }),
  );

  const row = el('div', {
    class: 'task' + (t.completed ? ' done' : '') + (pendingDone ? ' completing' : '') + (blocked ? ' blocked' : '') + (state.ui.selectedTask === t.id ? ' sel' : ''),
    dataset: { id: t.id, flip: 't:' + t.id }, draggable: 'true', tabIndex: 0,
  },
    el('span', { class: 'grip' }, icon('grip')),
    check,
    el('div', { class: 't-body' }, title,
      t.description ? el('div', { class: 't-desc' }, t.description) : null,
      meta.childElementCount ? meta : null),
    actions);

  row.addEventListener('contextmenu', (e) => { e.preventDefault(); taskMenu(e, t); });
  // The whole row opens the task, not just the words — a bigger target, and the
  // padding around a title is where people actually click. Controls keep their own job,
  // and a drag across the text to copy it is not a click.
  row.addEventListener('click', (e) => {
    if (e.target.closest('button,a,input,textarea,select,.grip')) return;
    if (!window.getSelection()?.isCollapsed) return;
    openDetail(t.id);
  });
  row.addEventListener('keydown', (e) => {
    if (e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); openDetail(t.id); }
  });
  wireDrag(row, t);

  if (!kids.length || !expanded) return row;
  const sub = el('div', { class: 'subwrap' });
  for (const k of kids) if (!k.completed || state.settings.showCompleted) sub.append(taskRow(k, { ...opts, showProject: false, breakdown: false }));
  sub.append(addRow({ projectId: t.projectId, parentId: t.id, sectionId: t.sectionId }, 'Add sub-task'));
  return el('div', {}, row, sub);
}

/** Where a task came from, as a link back: the Canvas assignment or the email it was found in. */
export function sourceLink(t) {
  if (t.canvas?.link) return { href: t.canvas.link, icon: 'book', label: 'Canvas', title: 'Open the assignment in Canvas', open: 'Open in Canvas' };
  if (t.gmail?.link) return { href: t.gmail.link, icon: 'mail', label: 'Email', title: 'Open the email in Gmail', open: 'Open the email' };
  return null;
}

const iconBtn = (name, title, onClick) => el('button', { class: 'iconbtn sm', title, 'aria-label': title, onClick }, icon(name));
const trunc = (s, n = 34) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/* ------------------------------ completing ------------------------------
   Completing a task gets a moment. The box fills on the press, the row holds
   for a beat so you see it land, then the list closes up around it. Pressing
   again inside the beat takes it back. Every way of completing — the box, a
   board card, the panel, the E key — comes through here, so they all agree. */
const BEAT = 420;
const pending = new Map();   // task id → timer
export const isPending = (id) => pending.has(id);

function paintPending(id, on) {
  for (const n of document.querySelectorAll(`.task[data-id="${id}"],.card[data-id="${id}"]`)) n.classList.toggle('completing', on);
  for (const c of document.querySelectorAll(`.check[data-check="${id}"]`)) c.classList.toggle('on', on);
}

/** @param {{advance?: boolean}} opts advance: a keyboard flow, so selection moves on to the next row */
export function completeTask(id, { advance = false } = {}) {
  const t = getTask(id);
  if (!t) return;
  if (pending.has(id)) {                        // pressed again inside the beat: changed their mind
    clearTimeout(pending.get(id)); pending.delete(id); paintPending(id, false);
    return;
  }
  if (t.completed) {                            // reopening needs no ceremony
    snapshot('reopen task');
    flip(() => { toggleTask(id); flush(); });
    toastUndo('Reopened');
    return;
  }
  paintPending(id, true);
  pending.set(id, setTimeout(() => {
    pending.delete(id);
    const cur = getTask(id);
    if (!cur || cur.completed) return;
    const recurring = !!cur.due?.recurring;
    const next = advance && !recurring && state.ui.selectedTask === id ? neighbour(id) : undefined;
    snapshot('complete task');
    flip(() => {
      toggleTask(id);
      if (next !== undefined) state.ui.selectedTask = next;
      flush();
    });
    toastUndo(recurring ? `Completed — next up ${fmtDate(getTask(id)?.due?.date)}` : `Completed “${trunc(cur.content)}”`);
    if (!recurring) setTimeout(() => maybeAskActual(id), 900);   // after the completion toast has landed
  }, reduced() ? 160 : BEAT));
}

/** The row after this one (or before it, at the end of a list) — where a keyboard
    flow lands when the selected row goes away. Its own sub-tasks don't count. */
export function neighbour(id) {
  const rows = [...document.querySelectorAll('.task[data-id]')];
  const i = rows.findIndex((r) => r.dataset.id === id);
  if (i < 0) return null;
  const sub = rows[i].nextElementSibling?.classList.contains('subwrap') ? rows[i].nextElementSibling : null;
  const n = rows.slice(i + 1).find((r) => !sub?.contains(r)) || rows[i - 1];
  return n?.dataset.id ?? null;
}

/** Remove a task, letting the list close up around it. */
export function removeTask(id, { advance = false } = {}) {
  const next = advance && state.ui.selectedTask === id ? neighbour(id) : undefined;
  snapshot('delete task');
  flip(() => { deleteTask(id); if (next !== undefined) state.ui.selectedTask = next; flush(); });
}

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
    { label: 'Postpone to tomorrow', icon: 'chevronRight', onClick: () => { snapshot('postpone'); flip(() => { updateTask(t.id, { due: { ...(t.due || {}), date: addDays(t.due?.date || today(), 1) } }); flush(); }); toastUndo('Moved to tomorrow'); } },
    { label: 'Delete', icon: 'trash', danger: true, right: '⌫', onClick: async () => {
      const kids = childrenOf(t.id).length;
      if (kids && !(await confirmDialog({ title: 'Delete task?', message: `“${t.content}” has ${kids} sub-task${kids > 1 ? 's' : ''}, which will be deleted too.`, confirmLabel: 'Delete', danger: true }))) return;
      removeTask(t.id); toastUndo('Task deleted');
    } },
  ]);
}

/* ------------------------------ drag & drop ------------------------------ */
let dragId = null;

/* The browser's own drag image is a see-through snapshot of the row's text.
   Hand it a lifted copy instead, held at the point it was grabbed, so the
   thing under the pointer looks like the thing that was picked up. */
function dragImage(node, e) {
  const r = node.getBoundingClientRect();
  const g = node.cloneNode(true);
  for (const x of [g, ...g.querySelectorAll('[data-flip],[data-keep]')]) { x.removeAttribute('data-flip'); x.removeAttribute('data-keep'); }
  g.classList.remove('sel', 'dragging');
  g.classList.add('drag-image');
  Object.assign(g.style, { position: 'fixed', top: '-2000px', left: '0', width: r.width + 'px' });
  document.body.append(g);
  e.dataTransfer.setDragImage(g, e.clientX - r.left, e.clientY - r.top);
  setTimeout(() => g.remove(), 0);
}

export function wireDrag(node, t) {
  node.addEventListener('dragstart', (e) => {
    dragId = t.id; node.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', t.id);
    dragImage(node, e);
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
    const id = dragId;
    snapshot('reorder');
    // the rows slide into their new order rather than jumping to it
    flip(() => { moveTask(id, { projectId: t.projectId, sectionId: t.sectionId, parentId: t.parentId, ...(above ? { beforeId: t.id } : { afterId: t.id }) }); flush(); });
  });
}
export const getDragId = () => dragId;

/* ------------------------------ board card ------------------------------ */
export function taskCard(t) {
  const kids = childrenOf(t.id);
  const card = el('div', {
    class: 'card' + (pending.has(t.id) ? ' completing' : ''), dataset: { id: t.id, flip: 't:' + t.id }, draggable: 'true', tabIndex: 0,
    onClick: () => openDetail(t.id),
    onKeydown: (e) => { if (e.target === card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openDetail(t.id); } },
  },
    el('div', { class: 'ct-row' },
      el('button', {
        class: `check p${t.priority}` + (t.completed || pending.has(t.id) ? ' on' : ''), dataset: { check: t.id },
        'aria-label': t.completed ? 'Reopen task' : 'Complete task',
        onClick: (e) => { e.stopPropagation(); completeTask(t.id); },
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
  card.addEventListener('dragstart', (e) => { dragId = t.id; card.classList.add('dragging'); e.dataTransfer.setData('text/plain', t.id); dragImage(card, e); });
  card.addEventListener('dragend', () => { dragId = null; card.classList.remove('dragging'); });
  return card;
}
