/* ---------------------------------------------------------------
   stats.js — Insights: productivity stats, streaks, heat map and
   the weekly review.
   --------------------------------------------------------------- */
import { el, icon, colorOf, fmtDate, fmtDur, today, addDays, dayDiff, parseYmd, DOW, sortBy, sum } from '../util.js';
import { state, karmaStats } from '../store.js';
import { bar, md } from './shell.js';
import { openAI } from './aipanel.js';
import { weeklyReview, projectHealth } from '../ai/engine.js';
/* removed: unused import from './detail.js' */

export function renderStats(host) {
  const page = el('div', { class: 'page wide' });
  host.append(page);
  const k = karmaStats();
  const r = weeklyReview();

  page.append(el('div', { class: 'page-head' },
    el('h1', { class: 'page-title' }, icon('trending'), 'Insights'),
    el('div', { class: 'page-sub' }, 'What actually got done, and what the pattern says.')));

  /* ---------------- headline stats ---------------- */
  const goalPct = Math.round((k.todayDone / Math.max(1, state.settings.dailyGoal)) * 100);
  page.append(el('div', { class: 'stat-grid' },
    statCard('Today', String(k.todayDone), `goal ${state.settings.dailyGoal}`, bar(goalPct, goalPct >= 100 ? 'ok' : '')),
    statCard('This week', String(k.weekDone), `goal ${state.settings.weeklyGoal}`, bar(Math.round((k.weekDone / Math.max(1, state.settings.weeklyGoal)) * 100), k.weekDone >= state.settings.weeklyGoal ? 'ok' : '')),
    statCard('Streak', `${k.streak}`, k.streak === 1 ? 'day' : 'days'),
    statCard('Karma', k.karma.toLocaleString(), k.level + (k.nextAt ? ` · ${k.nextAt - k.karma} to next` : ''), k.nextAt ? bar(Math.round(((k.karma - k.prevAt) / (k.nextAt - k.prevAt)) * 100)) : null),
    statCard('All time', String(k.totalDone), 'tasks completed'),
  ));

  /* ---------------- heat map ---------------- */
  const heat = el('div', { class: 'heat' });
  const startDay = addDays(today(), -181);
  const max = Math.max(1, ...Object.values(k.byDay));
  for (let i = 0; i < 182; i++) {
    const d = addDays(startDay, i);
    const n = k.byDay[d] || 0;
    const level = n === 0 ? 0 : n >= max * 0.75 ? 4 : n >= max * 0.5 ? 3 : n >= max * 0.25 ? 2 : 1;
    heat.append(el('i', { dataset: { l: String(level) }, title: `${fmtDate(d, { weekday: false })} — ${n} completed` }));
  }
  page.append(el('div', { class: 'card2' },
    el('div', { class: 'c2h' }, icon('history'), el('span', {}, 'Last six months'), el('span', { class: 'spacer' }),
      el('span', { class: 'muted small' }, `${sum(Object.values(k.byDay))} completions`)),
    heat));

  /* ---------------- weekly review ---------------- */
  const days = [];
  for (let d = r.start; d <= r.end; d = addDays(d, 1)) days.push(d);
  const maxDay = Math.max(1, ...days.map((d) => r.byDay[d] || 0));
  const week = el('div', { class: 'chartbars' });
  for (const d of days) {
    const n = r.byDay[d] || 0;
    week.append(el('div', { class: 'cb', title: `${fmtDate(d)} — ${n}` },
      el('span', {}, n ? String(n) : ''),
      el('i', { style: { height: `${(n / maxDay) * 100}%` } }),
      el('span', {}, DOW[parseYmd(d).getDay()][0])));
  }

  page.append(el('div', { class: 'card2' },
    el('div', { class: 'c2h' }, icon('award'), el('span', {}, `Week of ${fmtDate(r.start, { weekday: false })}`),
      el('span', { class: 'spacer' }),
      el('button', { class: 'btn sm assist', onClick: () => openAI('review') }, icon('assist'), 'Full review')),
    el('div', { class: 'week-grid' },
      el('div', { class: 'week-chart' }, week),
      el('div', { class: 'grow' },
        el('div', { class: 'kv-row mb-12' },
          mini('Completed', String(r.done.length)),
          mini('Added', String(r.created.length), r.created.length > r.done.length * 1.4 ? 'var(--warn)' : null),
          mini('Slipped', String(r.slipped.length), r.slipped.length > 3 ? 'var(--danger)' : null),
          mini('Time', fmtDur(r.doneMin))),
        ...r.observations.slice(0, 3).map((o) => el('div', { class: 'c2b mt-8' + (o.tone === 'warn' ? ' strong' : '') }, md(o.text)))))));

  /* ---------------- project health ---------------- */
  const projects = state.projects.filter((p) => !p.inbox && !p.archived);
  if (projects.length) {
    const rows = sortBy(projects.map((p) => ({ p, h: projectHealth(p) })), (x) => -(x.h.active));
    page.append(el('div', { class: 'sec' },
      el('div', { class: 'sec-head' }, icon('hash'), el('span', {}, 'Projects')),
      ...rows.map(({ p, h }) => el('div', {
        class: 'task clickable', onClick: () => { state.ui.view = { type: 'project', id: p.id }; import('../store.js').then((m) => m.emit()); },
      },
        el('span', { class: 'dot lead-dot', style: { background: colorOf(p.color) } }),
        el('div', { class: 't-body' },
          el('div', { class: 't-title' }, p.name),
          el('div', { class: 't-meta' },
            el('span', {}, `${h.done}/${h.total} done`),
            h.remaining ? el('span', {}, `· ${fmtDur(h.remaining)} left`) : null,
            p.deadline ? el('span', { class: dayDiff(p.deadline, today()) < 3 ? 'critical' : '' }, `· deadline ${fmtDate(p.deadline)}`) : null,
            h.idleDays !== null && h.idleDays > 14 ? el('span', { class: 'strong' }, `· idle ${h.idleDays}d`) : null,
            h.onTrack === false ? el('span', { class: 'critical' }, `· projected ${fmtDate(h.eta)}`) : null)),
        el('div', { class: 'bar-cell' }, bar(h.pct, h.pct > 66 ? 'ok' : h.pct > 33 ? '' : 'warn')),
        el('span', { class: 'muted small pct-cell' }, h.pct + '%')))));
  }

  /* ---------------- distribution ---------------- */
  const active = state.tasks.filter((t) => !t.completed);
  const byPrio = [1, 2, 3, 4].map((p) => active.filter((t) => t.priority === p).length);
  const totalA = Math.max(1, active.length);
  page.append(el('div', { class: 'card2' },
    el('div', { class: 'c2h' }, icon('scale'), el('span', {}, 'Open work')),
    el('div', { class: 'kv-row mt-16' },
      ...byPrio.map((n, i) => el('div', { class: 'prio-stat' },
        el('div', { class: 'flex' }, el('span', { class: 'dot', style: { background: `var(--p${i + 1})` } }), el('span', { class: 'small' }, `P${i + 1}`), el('span', { class: 'muted small' }, String(n))),
        el('div', { class: 'mt-8' }, bar(Math.round((n / totalA) * 100))))),
      el('div', { class: 'grow' }),
      mini('No date', String(active.filter((t) => !t.due?.date).length)),
      mini('No estimate', String(active.filter((t) => !t.duration).length)),
      mini('Blocked', String(active.filter((t) => (t.dependsOn || []).some((d) => { const x = state.tasks.find((y) => y.id === d); return x && !x.completed; })).length)),
    )));
}

function statCard(label, value, sub, extra) {
  return el('div', { class: 'stat' },
    el('div', { class: 'lbl' }, label),
    el('div', { class: 'val' }, value),
    sub ? el('div', { class: 'sub' }, sub) : null,
    extra ? el('div', { class: 'extra' }, extra) : null);
}
const mini = (label, value, tone) => el('div', {},
  el('div', { class: 'kv-k' }, label),
  el('div', { class: 'kv-v' + (tone === 'var(--danger)' ? ' crit' : '') }, value));
