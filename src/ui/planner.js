/* ---------------------------------------------------------------
   planner.js — the workload view: capacity over time, what to do
   next and why, and the unscheduled backlog.
   --------------------------------------------------------------- */
import { el, icon, colorOf, fmtDate, fmtDur, parseYmd, DOW, sortBy, sum, clamp, today } from '../util.js';

const compactHours = (m) => (m >= 60 ? `${Math.round(m / 6) / 10}h` : `${m}m`);
import { state, getProject, snapshot, save, emit, isBlocked } from '../store.js';
import { taskRow } from './task.js';
import { openDetail } from './detail.js';
import { openAI } from './aipanel.js';
import { toast, toastUndo } from './shell.js';
import { nextUp, loadProfile, planSchedule, applyPlan } from '../ai/engine.js';

export function renderPlanner(host) {
  const page = el('div', { class: 'page wide' });
  host.append(page);

  page.append(el('div', { class: 'page-head' },
    el('h1', { class: 'page-title' }, icon('compass'), 'Planner'),
    el('div', { class: 'page-sub' }, 'What the next two weeks actually look like against the hours you have.')));

  /* ---------------- workload ---------------- */
  const profile = loadProfile(14);
  const over = profile.filter((p) => p.capacity > 0 && p.total > p.capacity);
  const offDays = profile.filter((p) => p.capacity === 0 && p.total > 0);
  const maxV = Math.max(...profile.map((p) => Math.max(p.total, p.capacity)), 60);

  const chart = el('div', { class: 'wl' });
  for (const p of profile) {
    const pct = (p.total / maxV) * 100;
    const capPct = (p.capacity / maxV) * 100;
    const tone = p.capacity === 0 ? (p.total ? ' over off' : ' off') : p.total > p.capacity ? ' over' : p.total > p.capacity * 0.8 ? ' near' : '';
    const col = el('div', {
      class: 'wl-col' + (p.day === today() ? ' today' : ''),
      title: `${fmtDate(p.day)}\n${fmtDur(p.total) || 'nothing'} planned · ${fmtDur(p.capacity) || 'non-working day'}`,
    },
      el('span', { class: 'wl-val' }, p.total ? compactHours(p.total) : ''),
      el('div', { class: 'wl-track' },
        el('i', { class: 'wl-bar' + tone, style: { height: clamp(pct, 1, 100) + '%' } }),
        p.capacity ? el('span', { class: 'wl-cap', style: { bottom: clamp(capPct, 0, 100) + '%' } }) : null),
      el('span', { class: 'wl-day' }, `${DOW[parseYmd(p.day).getDay()][0]} ${parseYmd(p.day).getDate()}`));
    col.addEventListener('click', () => { state.ui.calAnchor = p.day; state.ui.calRange = 'day'; state.ui.view = { type: 'upcoming' }; emit(); });
    chart.append(col);
  }

  page.append(el('div', { class: 'card2' },
    el('div', { class: 'c2h' }, icon('trending'), el('span', {}, 'Workload — next 14 days'), el('span', { class: 'spacer' }),
      el('span', { class: 'muted small' }, 'dashed line = daily capacity'),
      el('button', { class: 'btn sm assist', onClick: () => openAI('schedule', {}) }, icon('assist'), 'Auto time-block')),
    chart,
    over.length
      ? el('div', { class: 'c2b critical mt-16' },
        `${over.length} day${over.length > 1 ? 's are' : ' is'} over capacity — ${over.slice(0, 3).map((p) => `${fmtDate(p.day, { weekday: false })} by ${fmtDur(p.total - p.capacity)}`).join(', ')}. Days like this do not compress; they push their overflow into the following day.`)
      : el('div', { class: 'c2b mt-16' }, offDays.length
        ? `Nothing is over capacity, though ${offDays.length} day${offDays.length > 1 ? 's' : ''} you don't work ${offDays.length > 1 ? 'have' : 'has'} work on ${offDays.length > 1 ? 'them' : 'it'} — ${offDays.slice(0, 3).map((p) => fmtDate(p.day, { weekday: false })).join(', ')}.`
        : 'Nothing is over capacity in this window.')));

  /* ---------------- what next ---------------- */
  const filters = state.ui.plannerFilter || {};
  const chips = el('div', { class: 'flex wrap pad-y-12' },
    el('span', { class: 'muted small' }, 'I have'),
    ...[15, 30, 60, 120].map((m) => el('button', {
      class: 'btn sm' + (filters.minutes === m ? ' primary' : ' ghost'),
      onClick: () => { state.ui.plannerFilter = { ...filters, minutes: filters.minutes === m ? null : m }; emit(); },
    }, fmtDur(m))),
    el('span', { class: 'muted small ml-8' }, 'and I feel'),
    ...[['deep', 'sharp'], ['light', 'flat'], ['social', 'chatty']].map(([v, label]) => el('button', {
      class: 'btn sm' + (filters.energy === v ? ' primary' : ' ghost'),
      onClick: () => { state.ui.plannerFilter = { ...filters, energy: filters.energy === v ? null : v }; emit(); },
    }, label)));

  const picks = nextUp({ limit: 8, minutes: filters.minutes, energy: filters.energy });
  const nextSec = el('div', { class: 'sec' },
    el('div', { class: 'sec-head' }, icon('target'), el('span', {}, 'Do this next'), el('span', { class: 'spacer' })),
    chips);

  if (!picks.length) nextSec.append(el('div', { class: 'muted small pad-y-12' }, 'Nothing matches — try widening the filters.'));
  for (const p of picks) {
    const t = p.task;
    nextSec.append(el('div', { class: 'task' + (p.blocked ? ' blocked' : '') },
      el('button', {
        class: `check p${t.priority}`, onClick: async () => { const { toggleTask } = await import('../store.js'); snapshot('complete task'); toggleTask(t.id); toastUndo('Completed'); },
      }, icon('check')),
      el('div', { class: 't-body' },
        el('div', { class: 't-title', onClick: () => openDetail(t.id) }, t.content),
        el('div', { class: 't-meta' },
          el('span', { class: 'chip' }, fmtDur(p.minutes)),
          el('span', { class: 'chip' }, p.energy),
          el('span', { class: 'dot', style: { background: colorOf(getProject(t.projectId)?.color) } }),
          el('span', {}, getProject(t.projectId)?.name || ''),
          ...p.reasons.slice(0, 3).map((r) => el('span', { class: 'muted' }, '· ' + r)))),
      el('div', { class: 't-actions pinned' },
        el('button', { class: 'iconbtn', title: 'Break it down', onClick: () => openAI('decompose', { taskId: t.id }) }, icon('assist')),
        el('button', { class: 'iconbtn', title: 'Block time for it now', onClick: () => blockNow(t) }, icon('zap')))));
  }
  page.append(nextSec);

  /* ---------------- unscheduled backlog ---------------- */
  const backlog = sortBy(state.tasks.filter((t) => !t.completed && !t.due?.date && !t.parentId), (t) => t.priority);
  if (backlog.length) {
    page.append(el('div', { class: 'sec' },
      el('div', { class: 'sec-head' }, icon('inbox'), el('span', {}, 'Unscheduled'), el('span', { class: 'ct' }, String(backlog.length)),
        el('span', { class: 'spacer' }),
        el('span', { class: 'ct' }, fmtDur(sum(backlog.map((t) => t.duration || 0)))),
        el('button', { class: 'btn sm assist', onClick: () => openAI('schedule', { taskIds: backlog.map((t) => t.id) }) }, icon('assist'), 'Fit these in')),
      ...backlog.slice(0, 15).map((t) => taskRow(t))));
  }

  /* ---------------- blocked ---------------- */
  const blocked = state.tasks.filter((t) => !t.completed && isBlocked(t));
  if (blocked.length) {
    page.append(el('div', { class: 'sec' },
      el('div', { class: 'sec-head' }, icon('link'), el('span', {}, 'Blocked'), el('span', { class: 'ct' }, String(blocked.length))),
      el('div', { class: 'muted small pad-y-8' }, 'These cannot start yet. If the blocker belongs to someone else, chasing it is the only available action.'),
      ...blocked.slice(0, 10).map((t) => taskRow(t))));
  }
}

function blockNow(t) {
  const plan = planSchedule([t], { days: 7 });
  if (!plan.blocks.length) { toast(plan.unplaced[0]?.reason || 'No free slot found'); return; }
  snapshot('time-block task');
  applyPlan(plan);
  save(); emit();
  const b = plan.blocks[0];
  toastUndo(`Blocked ${fmtDate(b.day)} at ${b.start.slice(11)}`);
}
