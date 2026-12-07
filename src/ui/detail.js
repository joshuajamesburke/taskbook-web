/* ---------------------------------------------------------------
   detail.js — right-hand task detail panel.
   --------------------------------------------------------------- */
import { count } from '../metrics.js';
import { el, $, clear, icon, colorOf, fmtDate, fmtDur, fmtTime, relTime, sortBy, uid, keep, dateTone } from '../util.js';
import {
  state, getTask, getProject, getSection, getLabel, childrenOf, updateTask,
  deleteTask, dependents, snapshot, save, emit, projectPath,
} from '../store.js';
import { menu, toast, toastUndo, md } from './shell.js';
import { datePickerMenu, priorityMenu, labelMenu, durationMenu, energyMenu, dependencyMenu } from './pickers.js';
import { addRow } from './composer.js';
import { openAI } from './aipanel.js';
import { taskMenu, completeTask, isPending, sourceLink } from './task.js';
import { enter, leave } from './motion.js';
import { remind, OFFSETS, offsetLabel, offsetFor, hasTime, enableReminders } from '../reminders.js';

export function openDetail(id, opts = {}) {
  if (state.ui.selectedTask !== id) count('detail_open');
  state.ui.selectedTask = id;
  state.ui.detailOpts = opts;
  emit();
}
export function closeDetail() { state.ui.selectedTask = null; emit(); }

/* The panel slides in from the edge it lives on and leaves the same way. The
   exit is a transition, so opening a task while it is still going reverses it
   from wherever it got to rather than finishing the close first. */
let leaving = null;

export function renderDetail(host) {
  const t = getTask(state.ui.selectedTask);
  const app = $('#app');
  if (!t) {
    if (!host.hidden && !leaving) {
      const lastId = host.dataset.task;
      const hadFocus = host.contains(document.activeElement);
      leaving = leave(host, {
        ms: 200, remove: false,
        then: () => { leaving = null; host.hidden = true; host.classList.remove('leaving'); app.classList.remove('detail-open'); clear(host); },
      });
      // closing with the keyboard puts you back on the row you opened
      if (hadFocus) document.querySelector(`.task[data-id="${lastId}"]`)?.focus({ preventScroll: true });
    }
    return;
  }
  if (leaving) { leaving.cancel(); leaving = null; }
  const opening = host.hidden;
  host.hidden = false; app.classList.add('detail-open');
  host.dataset.task = t.id;
  host.dataset.scroll = 'detail:' + t.id;     // keeps its place across redraws of the same task
  clear(host);

  const proj = getProject(t.projectId), sec = getSection(t.sectionId);
  const kids = sortBy(childrenOf(t.id), (x) => x.order);
  const doneKids = kids.filter((k) => k.completed).length;

  /* ---------------- header ---------------- */
  host.append(el('div', { class: 'dt-head' },
    el('button', {
      class: `check p${t.priority}` + (t.completed || isPending(t.id) ? ' on' : ''), dataset: { check: t.id },
      title: t.completed ? 'Reopen' : 'Complete', 'aria-label': t.completed ? 'Reopen task' : 'Complete task',
      onClick: () => completeTask(t.id),
    }, icon('check')),
    el('button', {
      class: 'btn sm', onClick: () => { state.ui.view = { type: 'project', id: t.projectId }; emit(); },
    }, el('span', { class: 'dot', style: { background: colorOf(proj?.color) } }),
      el('span', {}, projectPath(t.projectId).map((p) => p.name).join(' / ') + (sec ? ' / ' + sec.name : ''))),
    el('span', { class: 'spacer' }),
    el('button', { class: 'iconbtn', title: 'Assist', onClick: (e) => aiMenu(e.currentTarget, t) }, icon('assist')),
    el('button', { class: 'iconbtn', title: 'More', onClick: (e) => taskMenu(e.currentTarget, t) }, icon('more')),
    el('button', { class: 'iconbtn', title: 'Close (Esc)', onClick: closeDetail }, icon('x')),
  ));

  const body = el('div', { class: 'dt-body' });
  host.append(body);

  /* ---------------- title + description ---------------- */
  const title = keep(el('textarea', { class: 'dt-title', rows: 1, value: t.content, spellcheck: 'false', 'aria-label': 'Task name' }), 'title:' + t.id);
  const autosize = (n) => { n.style.height = 'auto'; n.style.height = n.scrollHeight + 'px'; };
  title.addEventListener('input', () => autosize(title));
  title.addEventListener('blur', () => { const v = title.value.trim(); if (v && v !== t.content) { snapshot('rename task'); updateTask(t.id, { content: v }); } });
  title.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); title.blur(); } e.stopPropagation(); });

  const desc = keep(el('textarea', { class: 'dt-desc', value: t.description || '', placeholder: 'Add a description, acceptance criteria, links…', 'aria-label': 'Description' }), 'desc:' + t.id);
  desc.addEventListener('blur', () => { if (desc.value !== t.description) { snapshot('edit description'); updateTask(t.id, { description: desc.value }); } });
  desc.addEventListener('keydown', (e) => e.stopPropagation());
  body.append(title, desc);
  setTimeout(() => { autosize(title); if (state.ui.detailOpts?.editTitle) { title.focus(); title.select(); state.ui.detailOpts = {}; } }, 10);

  /* ---------------- attribute rows ---------------- */
  const row = (k, v) => el('div', { class: 'dt-row' }, el('span', { class: 'k' }, k), el('div', { class: 'v' }, v));
  const btn = (label, onClick, isSet, tone) => el('button', { class: 'btn sm' + (isSet ? ' set' : ''), 'data-tone': tone, onClick }, label);

  const src = sourceLink(t);
  body.append(el('div', { class: 'dt-fields' },
    src ? row('From', el('a', { class: 'btn sm', href: src.href, target: '_blank', rel: 'noopener', title: src.title }, icon(src.icon), src.open)) : null,
    row('Due', btn(t.due?.date ? fmtDate(t.due.date) + (t.due.time ? ', ' + fmtTime(t.due.time) : '') + (t.due.recurring ? ` · ↻ ${t.due.recurring}` : '') : 'Set date',
      (e) => datePickerMenu(e.currentTarget, t.due, (d) => { snapshot('change date'); updateTask(t.id, { due: d }); }), t.due ? 'var(--ok)' : null,
      t.completed ? null : dateTone(t.due?.date))),
    hasTime(t) && remind.supported ? row('Reminder', remind.on
      ? btn(offsetFor(t) == null ? 'None' : offsetLabel(offsetFor(t)), (e) => reminderMenu(e.currentTarget, t))
      : btn('Turn on reminders', async () => { if (!(await enableReminders())) toast('Notifications are blocked for Taskbook in this browser.'); })) : null,
    row('Deadline', btn(t.deadline ? fmtDate(t.deadline) : 'None',
      (e) => datePickerMenu(e.currentTarget, t.deadline ? { date: t.deadline } : null, (d) => { snapshot('set deadline'); updateTask(t.id, { deadline: d?.date || null }); }), t.deadline ? 'var(--p1)' : null)),
    row('Priority', btn('P' + t.priority, (e) => priorityMenu(e.currentTarget, t.priority, (p) => { snapshot('change priority'); updateTask(t.id, { priority: p }); }), t.priority < 4 ? `var(--p${t.priority})` : null)),
    row('Estimate', el('div', { class: 'flex' },
      btn(t.duration ? fmtDur(t.duration) : 'Add estimate', (e) => durationMenu(e.currentTarget, t.duration, (d) => { snapshot('set estimate'); updateTask(t.id, { duration: d }); })),
      !t.duration ? el('button', { class: 'btn sm assist-quiet', title: 'Let Assist estimate it',
        onClick: async () => { const { inferDuration } = await import('../ai/engine.js'); snapshot('estimate'); updateTask(t.id, { duration: inferDuration(t) }); toast('Estimated from the wording — adjust if it feels wrong'); } }, icon('assist'), 'Infer') : null)),
    row('Energy', btn(t.energy || 'Not set', (e) => energyMenu(e.currentTarget, t.energy, (v) => { snapshot('set energy'); updateTask(t.id, { energy: v }); }))),
    row('Labels', el('div', { class: 'flex wrap' },
      ...(t.labels || []).map((n) => el('button', { class: 'chip lab', title: 'Remove label',
        onClick: () => { snapshot('remove label'); updateTask(t.id, { labels: t.labels.filter((x) => x !== n) }); } }, '@' + n, ' ✕')),
      btn('+ Add', (e) => labelMenu(e.currentTarget, t.labels, (ls) => { snapshot('change labels'); updateTask(t.id, { labels: ls }); })))),
  ));

  /* ---------------- time blocks ---------------- */
  if ((t.timeBlock || []).length) {
    body.append(el('div', { class: 'dt-sec' },
      el('h4', {}, icon('zap'), 'Time blocks', el('span', { class: 'spacer' }),
        el('button', { class: 'btn sm', onClick: () => { snapshot('clear blocks'); updateTask(t.id, { timeBlock: [] }); } }, 'Clear')),
      ...t.timeBlock.map((b, i) => el('div', { class: 'act-item' },
        el('span', { class: 'ad accent' }, icon('clock')),
        el('span', {}, `${fmtDate(b.start.slice(0, 10))} · ${fmtTime(b.start.slice(11))}–${fmtTime(b.end.slice(11))}`),
        t.timeBlock.length > 1 ? el('span', { class: 'muted small' }, `session ${i + 1}/${t.timeBlock.length}`) : null))));
  }

  /* ---------------- dependencies ---------------- */
  const deps = (t.dependsOn || []).map(getTask).filter(Boolean);
  const blocking = dependents(t.id);
  body.append(el('div', { class: 'dt-sec' },
    el('h4', {}, icon('link'), 'Dependencies', el('span', { class: 'spacer' }),
      el('button', { class: 'btn sm', onClick: (e) => dependencyMenu(e.currentTarget, t, (ids) => { snapshot('change dependencies'); updateTask(t.id, { dependsOn: ids }); }) }, '+ Waits on')),
    deps.length ? el('div', {}, ...deps.map((d) => el('div', { class: 'act-item clickable', onClick: () => openDetail(d.id) },
      el('span', { class: 'ad' + (d.completed ? '' : ' strong') }, icon(d.completed ? 'check' : 'clock')),
      el('span', { class: d.completed ? 'strike' : '' }, d.content))))
      : el('div', { class: 'muted small' }, 'Nothing blocks this task.'),
    blocking.length ? el('div', { class: 'mt-12' },
      el('div', { class: 'muted small mb-4' }, `Blocks ${blocking.length}:`),
      ...blocking.map((d) => el('div', { class: 'act-item clickable', onClick: () => openDetail(d.id) },
        el('span', { class: 'ad' }, icon('gitBranch')), el('span', {}, d.content)))) : null,
  ));

  /* ---------------- sub-tasks ---------------- */
  const subs = el('div', { class: 'dt-sec' },
    el('h4', {}, icon('layers'), `Sub-tasks${kids.length ? ` ${doneKids}/${kids.length}` : ''}`, el('span', { class: 'spacer' }),
      el('button', { class: 'btn sm assist', onClick: () => openAI('decompose', { taskId: t.id }) }, icon('assist'), 'Break down')));
  for (const k of kids) {
    subs.append(el('div', { class: 'subtask-row' },
      el('button', { class: `check sm p${k.priority}` + (k.completed || isPending(k.id) ? ' on' : ''), dataset: { check: k.id },
        'aria-label': k.completed ? 'Reopen sub-task' : 'Complete sub-task',
        onClick: () => completeTask(k.id) }, icon('check')),
      el('span', { class: 'grow subtask-title' + (k.completed ? ' strike' : ''),
        onClick: () => openDetail(k.id) }, k.content),
      k.duration ? el('span', { class: 'muted small' }, fmtDur(k.duration)) : null,
      el('button', { class: 'iconbtn sm', onClick: () => { snapshot('delete sub-task'); deleteTask(k.id); } }, icon('x'))));
  }
  subs.append(addRow({ projectId: t.projectId, parentId: t.id, sectionId: t.sectionId, where: 'detail' }, 'Add sub-task'));
  body.append(subs);

  /* ---------------- comments ---------------- */
  const cSec = el('div', { class: 'dt-sec' }, el('h4', {}, icon('message'), `Comments${(t.comments || []).length ? ` (${t.comments.length})` : ''}`));
  for (const c of t.comments || []) {
    cSec.append(el('div', { class: 'cmt' },
      el('div', { class: 'av' + (c.ai ? ' assist' : '') }, c.ai ? icon('assist') : 'Y'),
      el('div', { class: 'cb' },
        el('div', { class: 'cm' }, (c.ai ? 'Assist' : 'You') + ' · ' + relTime(c.at)),
        el('div', { class: 'cx' }, md(c.text))),
      el('button', { class: 'iconbtn sm', onClick: () => { snapshot('delete comment'); updateTask(t.id, { comments: t.comments.filter((x) => x.id !== c.id) }); } }, icon('x'))));
  }
  const cIn = keep(el('textarea', { class: 'inp mt-8', rows: 2, placeholder: 'Add a comment… (⌘↵ to save)', 'aria-label': 'Add a comment' }), 'comment:' + t.id);
  cIn.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && cIn.value.trim()) {
      updateTask(t.id, { comments: [...(t.comments || []), { id: uid('c'), text: cIn.value.trim(), at: Date.now() }] });
      cIn.value = '';
    }
  });
  cSec.append(cIn);
  body.append(cSec);

  /* ---------------- footer meta ---------------- */
  body.append(el('div', { class: 'hr' }),
    el('div', { class: 'muted small' }, `Created ${relTime(t.createdAt)}${t.completedAt ? ` · completed ${relTime(t.completedAt)}` : ''}`));
  if (opening) enter(host);     // after the build, so the first frame painted is already the start of the slide
}

/* A task follows the default from Settings until it is given its own: `remind` is minutes before, or false for none. */
function reminderMenu(anchor, t) {
  const set = (v) => { snapshot('change reminder'); updateTask(t.id, { remind: v }); };
  const def = state.settings.remindBefore, own = t.remind !== undefined && t.remind !== null;
  return menu(anchor, [
    { header: 'Reminder' },
    { label: `Default (${Number.isFinite(def) ? offsetLabel(def).toLowerCase() : 'none'})`, icon: 'bell', checked: !own, onClick: () => set(null) },
    { sep: true },
    ...OFFSETS.map((m) => ({ label: offsetLabel(m), icon: 'clock', checked: own && t.remind === m, onClick: () => set(m) })),
    { sep: true },
    { label: 'No reminder', icon: 'x', checked: t.remind === false, onClick: () => set(false) },
  ]);
}

function aiMenu(anchor, t) {
  return menu(anchor, [
    { header: 'Assist' },
    { label: 'Break into steps', icon: 'split', onClick: () => openAI('decompose', { taskId: t.id }) },
    { label: 'Time-block this', icon: 'zap', onClick: () => openAI('schedule', { taskIds: [t.id] }) },
    { label: 'Review the plan around it', icon: 'shield', onClick: () => openAI('critique', { projectId: t.projectId }) },
    { label: 'Make it concrete', icon: 'target', onClick: async () => {
      const { rewriteVague } = await import('../ai/engine.js');
      const r = rewriteVague(t);
      menu(anchor, [{ header: 'Suggested rewrite' },
        { node: el('div', { class: 'menu-note' }, r.suggestion,
          el('div', { class: 'muted small mt-8' }, r.why)) },
        { label: 'Apply', icon: 'check', onClick: () => { snapshot('rewrite task'); updateTask(t.id, { content: r.suggestion }); toastUndo('Rewritten'); } }]);
    } },
  ]);
}
