/* ---------------------------------------------------------------
   fixmodals.js — the three plan-review fixes that need a decision
   per task rather than one button: rewriting vague titles, cutting
   a plan back to the time available, and clearing out stale tasks.
   --------------------------------------------------------------- */
import { el, fmtDur, today, addDays, sum, sortBy } from '../util.js';
import { state, getTask, getProject, updateTask, deleteTask, snapshot, save, emit } from '../store.js';
import { modal, md, toastUndo } from './shell.js';

/** Suggested rewrites for titles that are not next actions. */
export function rewriteModal(items) {
  if (!items?.length) return;
  const rows = items.map((i) => ({ ...i, on: true }));
  const list = el('div');
  const draw = () => list.replaceChildren(...rows.map((r) => el('div', { class: 'prop' },
    el('input', { class: 'cbx', type: 'checkbox', checked: r.on, 'aria-label': `Rewrite ${r.original}`, onChange: (e) => { r.on = e.target.checked; } }),
    el('div', { class: 'pb' },
      el('div', { class: 'muted small strike' }, r.original),
      el('input', { class: 'pt mt-4', value: r.suggestion, 'aria-label': 'New title', onInput: (e) => { r.suggestion = e.target.value; } }),
      el('div', { class: 'pm' }, r.why)))));
  draw();
  const m = modal({
    title: 'Suggested rewrites', icon: 'edit', wide: true, body: list,
    footer: [
      el('button', { class: 'btn ghost', onClick: () => m.close() }, 'Cancel'),
      el('button', {
        class: 'btn primary', onClick: () => {
          snapshot('rewrite tasks');
          let n = 0;
          rows.filter((r) => r.on).forEach((r) => { updateTask(r.taskId, { content: r.suggestion }, { silent: true }); n++; });
          save(); emit(); m.close(); toastUndo(`Rewrote ${n} tasks`);
        },
      }, 'Apply'),
    ],
  });
}

/** What to cut when the plan needs more hours than the window holds. */
export function triageModal(payload) {
  const tasks = sortBy((payload.taskIds || []).map(getTask).filter(Boolean), (t) => t.priority * 1000 - (t.duration || 0));
  const need = payload.overBy || 0;
  const rows = tasks.map((t) => ({ t, action: 'keep' }));
  // pre-select the cheapest way to close the gap: lowest priority, biggest first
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
        el('div', { class: 'pm' }, el('span', { class: 'chip' }, 'P' + r.t.priority),
          el('span', { class: 'chip' }, fmtDur(r.t.duration || 30)),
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
      el('button', {
        class: 'btn primary', onClick: () => {
          snapshot('triage plan');
          let deferred = 0, dropped = 0;
          for (const r of rows) {
            if (r.action === 'defer') { updateTask(r.t.id, { due: { ...(r.t.due || {}), date: addDays(r.t.due?.date || today(), 14) } }, { silent: true }); deferred++; }
            if (r.action === 'drop') { deleteTask(r.t.id); dropped++; }
          }
          save(); emit(); m.close(); toastUndo(`${deferred} deferred, ${dropped} dropped`);
        },
      }, 'Apply'),
    ],
  });
}

/** Tasks open for weeks with no date: keep, schedule, or let go. */
export function staleModal(taskIds) {
  const rows = (taskIds || []).map(getTask).filter(Boolean).map((t) => ({ t, action: 'keep' }));
  const list = el('div');
  const draw = () => list.replaceChildren(...rows.map((r) => el('div', { class: 'prop' },
    el('div', { class: 'pb' }, el('div', { class: 'pt' }, r.t.content),
      el('div', { class: 'pm' }, el('span', {}, `open ${Math.floor((Date.now() - r.t.createdAt) / 864e5)} days`),
        el('span', {}, getProject(r.t.projectId)?.name || ''))),
    el('div', { class: 'seg-inline' },
      ...[['keep', 'Keep'], ['schedule', 'Do this week'], ['drop', 'Delete']].map(([v, label]) => el('button', {
        class: 'btn sm' + (r.action === v ? ' primary' : ' ghost'), onClick: () => { r.action = v; draw(); },
      }, label))))));
  draw();
  const m = modal({
    title: 'Stale task review', icon: 'history', wide: true,
    body: el('div', {}, el('div', { class: 'card2' }, el('div', { class: 'c2b' }, 'Each of these has been open for over three weeks with no date. Deciding now costs less than re-reading them at every review.')), list),
    footer: [
      el('button', { class: 'btn ghost', onClick: () => m.close() }, 'Later'),
      el('button', {
        class: 'btn primary', onClick: () => {
          snapshot('stale review');
          let i = 0;
          for (const r of rows) {
            if (r.action === 'schedule') updateTask(r.t.id, { due: { date: addDays(today(), (i++ % 5) + 1) } }, { silent: true });
            if (r.action === 'drop') deleteTask(r.t.id);
          }
          save(); emit(); m.close(); toastUndo('Reviewed');
        },
      }, 'Apply'),
    ],
  });
}
