/* ---------------------------------------------------------------
   views.js — topbar + the list and board views + the router.
   --------------------------------------------------------------- */
import { count } from '../metrics.js';
import {
  el, $, clear, icon, colorOf, fmtDate, fmtDur, today, addDays, dayDiff, sortBy, groupBy,
  sum, DOW_FULL, MON, parseYmd,
} from '../util.js';
import {
  state, getTask, getProject, getLabel, getFilter, inbox, projectTasks, subprojects, addSection,
  deleteSection, save, emit, flush, snapshot, moveTask, isBlocked, isOverdue, updateTask, dayRank, setDayOrder,
} from '../store.js';
import { flip } from './motion.js';
import { runFilter } from '../filters.js';
import { taskRow, taskCard } from './task.js';
import { sortable } from './drag.js';
import { addRow, dropInlineComposer } from './composer.js';
import { menu, toastUndo, emptyState, segmented, promptDialog, confirmDialog, ring, bar } from './shell.js';
import { openAI, closeAI } from './aipanel.js';
import { projectModal, filterModal } from './sidebar.js';
import { renderCalendar } from './calendar.js';
import { renderStats } from './stats.js';
import { renderPlanner } from './planner.js';
import { renderIncoming } from './incoming.js';
import { projectHealth } from '../ai/engine.js';

export const isNarrow = () => window.matchMedia('(max-width:900px)').matches;

/** On wide screens the sidebar collapses in place; on narrow ones it slides over. */
export function toggleSidebar() {
  if (isNarrow()) state.ui.drawer = !state.ui.drawer;
  else { state.ui.sidebarCollapsed = !state.ui.sidebarCollapsed; save(); }
  emit();
}

/* ============================ router ============================ */
let lastView = null;
export function renderMain(topbar, view) {
  const v = state.ui.view;
  const ctx = viewContext(v);
  const vk = JSON.stringify(v) + '|' + ctx.layout;
  if (vk !== lastView) { lastView = vk; dropInlineComposer(); }
  clear(topbar); clear(view);
  renderTopbar(topbar, ctx);

  if (v.type === 'stats') return renderStats(view);
  if (v.type === 'planner') return renderPlanner(view);
  if (v.type === 'incoming') return renderIncoming(view);
  if (v.type === 'upcoming' && ctx.layout === 'calendar') return renderCalendar(view, { mode: state.ui.calRange });
  if (v.type === 'upcoming' && ctx.layout === 'board') return renderUpcomingBoard(view, ctx);
  if (ctx.layout === 'calendar') return renderCalendar(view, { mode: state.ui.calRange, tasks: ctx.tasks, ctx });
  if (ctx.layout === 'board') return renderBoard(view, ctx);
  return renderList(view, ctx);
}

/** Resolve the current view into a title, task set and layout. */
export function viewContext(v) {
  const T = today();
  switch (v.type) {
    case 'inbox': {
      const p = inbox();
      return { title: 'Inbox', icon: 'inbox', projectId: p?.id, tasks: projectTasks(p?.id), layout: 'list', sub: 'Everything without a home yet' };
    }
    case 'today': {
      const tasks = state.tasks.filter((t) => !t.completed && t.due?.date && t.due.date <= T);
      return { title: 'Today', icon: 'calendar', tasks, layout: 'list', isToday: true, sub: `${DOW_FULL[new Date().getDay()]}, ${MON[new Date().getMonth()]} ${new Date().getDate()}` };
    }
    case 'completed': {
      const tasks = sortBy(state.tasks.filter((t) => t.completed), (t) => -(t.completedAt || 0)).slice(0, 200);
      return { title: 'Completed', icon: 'check', tasks, layout: 'list', showDone: true, sub: `${tasks.length} most recent` };
    }
    case 'project': {
      const p = getProject(v.id);
      if (!p) return { title: 'Project not found', tasks: [], layout: 'list' };
      const tasks = projectTasks(p.id, { includeDone: state.settings.showCompleted });
      return {
        title: p.name, project: p, projectId: p.id, color: p.color, tasks, sections: sortBy(state.sections.filter((s) => s.projectId === p.id), (s) => s.order),
        layout: state.ui.layout[p.id] || p.view || 'list',
        sub: [p.goal ? p.goal.slice(0, 110) + (p.goal.length > 110 ? '…' : '') : null, p.deadline ? `Deadline ${fmtDate(p.deadline)}` : null].filter(Boolean).join(' · '),
      };
    }
    case 'label': {
      const l = getLabel(v.id);
      return { title: '@' + v.id, icon: 'tag', color: l?.color, tasks: state.tasks.filter((t) => !t.completed && (t.labels || []).includes(v.id)), layout: 'list' };
    }
    case 'filter': {
      const f = getFilter(v.id);
      if (!f) return { title: 'Filter not found', tasks: [], layout: 'list' };
      return { title: f.name, icon: 'filter', color: f.color, filter: f, tasks: runFilter(f.query), layout: 'list', sub: f.query };
    }
    case 'planner':
      return { title: 'Planner', icon: 'compass', tasks: state.tasks.filter((t) => !t.completed), layout: 'planner' };
    case 'stats':
      return { title: 'Insights', icon: 'trending', tasks: state.tasks, layout: 'stats' };
    case 'incoming':
      return { title: 'Incoming', icon: 'incoming', tasks: [], layout: 'incoming' };
    case 'upcoming': {
      const layout = state.ui.layout.upcoming || 'calendar';
      // The calendar also places undated work; list and board are about dates, so they show only dated tasks.
      const tasks = state.tasks.filter((t) => !t.completed && (layout === 'calendar' || t.due?.date));
      return { title: 'Upcoming', icon: 'calendarDays', tasks, layout, isUpcoming: true, showProject: true };
    }
    case 'search': {
      const q = (v.q || '').toLowerCase();
      return { title: `Search “${v.q}”`, icon: 'search', tasks: state.tasks.filter((t) => (t.content + ' ' + (t.description || '')).toLowerCase().includes(q)), layout: 'list', showDone: true };
    }
    default:
      return { title: 'Upcoming', icon: 'calendarDays', tasks: state.tasks.filter((t) => !t.completed), layout: 'calendar' };
  }
}

/* ============================ topbar ============================ */
function renderTopbar(host, ctx) {
  const v = state.ui.view;
  host.append(
    el('button', { class: 'iconbtn', title: 'Toggle sidebar (M)', onClick: toggleSidebar }, icon('menu')),
    // board and calendar have no page header, so the topbar names them there
    ['board', 'calendar'].includes(ctx.layout)
      ? el('div', { class: 'crumb' },
        ctx.color ? el('span', { class: 'dot', style: { background: colorOf(ctx.color) } }) : ctx.icon ? icon(ctx.icon) : null,
        el('strong', {}, ctx.title))
      : el('span'),
    el('span', { class: 'spacer' }),
  );

  if (ctx.project) {
    const h = projectHealth(ctx.project);
    host.append(el('button', {
      class: 'btn sm', title: 'Project progress', onClick: () => openAI('critique', { projectId: ctx.project.id }),
    }, el('span', { class: 'bar-inline' }, bar(h.pct, h.pct > 66 ? 'ok' : h.pct > 33 ? '' : 'warn')), `${h.pct}%`));
  }

  if (ctx.layout === 'calendar') {
    host.append(segmented([{ label: 'Day', value: 'day' }, { label: 'Week', value: 'week' }, { label: 'Month', value: 'month' }],
      state.ui.calRange, (r) => { state.ui.calRange = r; emit(); }));
  }

  if (ctx.projectId || ctx.isUpcoming) {
    const key = ctx.isUpcoming ? 'upcoming' : ctx.projectId;
    host.append(segmented(
      [{ label: 'List', value: 'list' }, { label: 'Board', value: 'board' }, { label: 'Calendar', value: 'calendar' }],
      ctx.layout, (l) => { state.ui.layout[key] = l; save(); emit(); count(`layout_${l}`); }));
  }

  host.append(
    el('button', { class: 'iconbtn', title: 'Sort & group', onClick: (e) => sortMenu(e.currentTarget, ctx) }, icon('filter')),
    el('button', {
      class: 'btn sm assist' + (state.ui.aiPanel ? ' set' : ''), title: 'Assist (A)',
      onClick: () => (state.ui.aiPanel ? closeAI() : openAI('ask')),
    }, icon('assist'), 'Assist'),
    el('button', { class: 'iconbtn', title: 'View options', onClick: (e) => viewMenu(e.currentTarget, ctx) }, icon('more')),
  );
}

function sortMenu(anchor, ctx) {
  const set = (k, v) => { state.ui[k] = v; save(); emit(); };
  return menu(anchor, [
    { header: 'Sort by' },
    ...[['default', 'Manual order'], ['priority', 'Priority'], ['due', 'Due date'], ['added', 'Date added'], ['name', 'Name'], ['duration', 'Estimate'], ['smart', 'Smart (urgency)']]
      .map(([v, label]) => ({ label, checked: state.ui.sortBy === v, onClick: () => set('sortBy', v) })),
    { sep: true }, { header: 'Group by' },
    ...[['default', 'None / sections'], ['priority', 'Priority'], ['due', 'Due date'], ['project', 'Project'], ['label', 'Label'], ['energy', 'Energy']]
      .map(([v, label]) => ({ label, checked: state.ui.groupBy === v, onClick: () => set('groupBy', v) })),
  ]);
}
function viewMenu(anchor, ctx) {
  return menu(anchor, [
    { label: state.settings.showCompleted ? 'Hide completed' : 'Show completed', icon: 'eye', onClick: () => { state.settings.showCompleted = !state.settings.showCompleted; save(); emit(); } },
    ctx.project ? { sep: true } : null,
    ctx.project ? { label: 'Edit project', icon: 'edit', onClick: () => projectModal(ctx.project) } : null,
    ctx.project ? { label: 'Add section', icon: 'layers', onClick: async () => { const n = await promptDialog({ title: 'New section', label: 'Name' }); if (n) addSection(ctx.project.id, n); } } : null,
    ctx.filter ? { label: 'Edit filter', icon: 'edit', onClick: () => filterModal(ctx.filter) } : null,
    { sep: true },
    { label: 'Review this plan', icon: 'shield', onClick: () => openAI('critique', ctx.project ? { projectId: ctx.project.id } : {}) },
    { label: 'Time-block these tasks', icon: 'zap', onClick: () => openAI('schedule', ctx.project ? { projectId: ctx.project.id } : { taskIds: ctx.tasks.map((t) => t.id) }) },
    { label: 'Extract tasks from notes', icon: 'file', onClick: () => openAI('extract', { projectId: ctx.projectId }) },
  ]);
}

/* ============================ list view ============================ */
export function renderList(host, ctx) {
  const page = el('div', { class: 'page' });
  host.append(page);

  page.append(el('div', { class: 'page-head' },
    el('h1', { class: 'page-title' }, ctx.title,
      ctx.tasks.length ? el('span', { class: 'count' }, String(ctx.tasks.length)) : null),
    ctx.sub ? el('div', { class: 'page-sub' }, ctx.sub) : null));

  if (ctx.isToday) todayHeader(page, ctx);
  if (ctx.project) projectHeader(page, ctx);

  const groups = buildGroups(ctx);

  if (!ctx.tasks.length) {
    page.append(emptyState('check', emptyTitle(ctx), emptyBody(ctx),
      el('button', { class: 'btn primary', onClick: () => import('./cmdk.js').then((m) => m.openQuickAdd({ projectId: ctx.projectId })) }, icon('plus'), 'Add a task')));
    if (ctx.projectId) page.append(addRow({ projectId: ctx.projectId }));
    return;
  }

  for (const g of groups) {
    if (!g.tasks.length && !g.section) continue;
    const gk = 'g:' + (ctx.projectId || ctx.title) + ':' + g.key;
    const collapsed = state.ui.collapsed[gk] === true;
    const sec = el('div', { class: 'sec' + (collapsed ? ' collapsed' : '') });
    if (g.label) {
      sec.append(el('div', {
        class: 'sec-head', dataset: { flip: 'h:' + gk }, role: 'button', tabIndex: 0, 'aria-expanded': String(!collapsed),
        // what's below glides into the space rather than jumping, and the twisty turns rather than flips
        onClick: () => {
          flip(() => { state.ui.collapsed[gk] = !collapsed; save(); flush(); });
          document.querySelector(`[data-flip="h:${CSS.escape(gk)}"] .twisty`)?.animate(
            [{ transform: `rotate(${collapsed ? 0 : 90}deg)` }, { transform: `rotate(${collapsed ? 90 : 0}deg)` }],
            { duration: 200, easing: 'cubic-bezier(.2,0,0,1)' });
        },
        onKeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); e.currentTarget.click(); } },
      },
        el('span', { class: 'twisty' + (collapsed ? '' : ' open') }, icon('chevronRight')),
        g.dot ? el('span', { class: 'dot', style: { background: colorOf(g.dot) } }) : null,
        el('span', {}, g.label),
        el('span', { class: 'ct' }, String(g.tasks.length)),
        g.meta ? el('span', { class: 'ct' }, g.meta) : null,
        el('span', { class: 'spacer' }),
        g.section ? el('span', { class: 'row-act' }, el('button', {
          class: 'iconbtn sm',
          onClick: (e) => { e.stopPropagation(); sectionMenu(e.currentTarget, g.section); },
        }, icon('more'))) : null));
    }
    const bodyEl = el('div', { class: 'sec-body' });
    for (const t of g.tasks) bodyEl.append(taskRow(t, { showProject: ctx.showProject ?? !ctx.projectId }));
    if (ctx.projectId && !ctx.showDone) bodyEl.append(addRow({ projectId: ctx.projectId, sectionId: g.section?.id || null, due: ctx.isToday ? { date: today() } : undefined }));
    else if (ctx.isToday && g.key === 'today') bodyEl.append(addRow({ due: { date: today() } }));
    else if (ctx.isUpcoming && g.date) bodyEl.append(addRow({ due: { date: g.date } }));
    sec.append(bodyEl);
    sortable(sec, bodyEl, dropFor(ctx, g));
    page.append(sec);
  }

  if (ctx.project) {
    const subs = subprojects(ctx.project.id);
    if (subs.length) {
      page.append(el('div', { class: 'sec' }, el('div', { class: 'sec-head', dataset: { flip: 'h:subprojects' } }, icon('layers'), el('span', {}, 'Sub-projects')),
        ...subs.map((p) => {
          const h = projectHealth(p);
          return el('div', { class: 'task clickable', dataset: { flip: 'p:' + p.id }, onClick: () => { state.ui.view = { type: 'project', id: p.id }; emit(); } },
            el('span', { class: 'dot lead-dot', style: { background: colorOf(p.color) } }),
            el('div', { class: 't-body' }, el('div', { class: 't-title' }, p.name),
              el('div', { class: 't-meta' }, el('span', {}, `${h.done}/${h.total} done`), p.deadline ? el('span', {}, `· deadline ${fmtDate(p.deadline)}`) : null)),
            el('div', { class: 'bar-cell' }, bar(h.pct, h.pct > 66 ? 'ok' : '')));
        })));
    }
  }
}

function emptyTitle(ctx) {
  if (ctx.isToday) return 'Nothing due today';
  if (ctx.filter) return 'No tasks match this filter';
  if (ctx.showDone) return 'Nothing completed yet';
  return 'Nothing here yet';
}
function emptyBody(ctx) {
  if (ctx.isToday) return 'A clear day. Check the Planner to pull work forward, or ask the assistant what deserves the time.';
  if (ctx.filter) return `Query: ${ctx.filter.query}`;
  return 'Add a task, or paste your notes into the assistant and let it pull the actions out.';
}

/* ---- today header: overdue banner + workload ---- */
function todayHeader(page, ctx) {
  const overdue = ctx.tasks.filter(isOverdue);
  if (!overdue.length) return;
  const mins = sum(overdue.map((t) => t.duration || 30));
  page.append(el('div', {
    class: 'card2 alert',
  },
    el('div', { class: 'c2h' }, el('span', { class: 'sev high' }),
      el('span', {}, `${overdue.length} overdue · ${fmtDur(mins)}`), el('span', { class: 'spacer' }),
      el('button', { class: 'btn sm', onClick: () => {
        snapshot('reschedule overdue');
        overdue.forEach((t) => updateTask(t.id, { due: { ...t.due, date: today() } }, { silent: true }));
        save(); emit(); toastUndo(`Moved ${overdue.length} tasks to today`);
      } }, icon('refresh'), 'Move to today'),
      el('button', { class: 'btn sm assist', onClick: () => openAI('brief') }, icon('assist'), 'Triage')),
    el('div', { class: 'c2b' }, overdue.length > 4
      ? 'A backlog this size stops working as a to-do list. Reschedule what you will not do today rather than letting it roll again — the roll is what makes the list stop meaning anything.'
      : 'Overdue work carries interest. Clear it first or move it deliberately.')));
}

function projectHeader(page, ctx) {
  const p = ctx.project, h = projectHealth(p);
  if (!p.deadline && !p.goal) return;
  const days = p.deadline ? dayDiff(p.deadline, today()) : null;
  page.append(el('div', { class: 'score' },
    ring(h.pct, 54),
    el('div', { class: 'grow' },
      el('div', { class: 'kv-row' },
        stat('Done', `${h.done}/${h.total}`),
        stat('Remaining', fmtDur(h.remaining)),
        days !== null ? stat('Deadline', days < 0 ? `${-days}d ago` : `${days}d left`, days < 3) : null,
        h.eta ? stat('Projected finish', fmtDate(h.eta), h.onTrack === false) : null,
        h.needPerDay ? stat('Needed / day', fmtDur(Math.round(h.needPerDay)), h.needPerDay > state.settings.dailyCapMin) : null),
      h.onTrack === false ? el('div', { class: 'small mt-12 critical' },
        `At the current completion rate this finishes around ${fmtDate(h.eta)} — ${dayDiff(h.eta, p.deadline)} days past the deadline. Either the scope or the date has to move.`) : null),
    el('button', { class: 'btn assist', onClick: () => openAI('critique', { projectId: p.id }) }, icon('assist'), 'Review plan')));
}
const stat = (k, v, crit) => el('div', {}, el('div', { class: 'kv-k' }, k),
  el('div', { class: 'kv-v' + (crit ? ' crit' : '') }, v));

/* ---- grouping & sorting ---- */
function buildGroups(ctx) {
  let tasks = ctx.tasks.filter((t) => (ctx.showDone || state.settings.showCompleted) ? true : !t.completed);
  // hide sub-tasks whose parent is in the same list (they render nested)
  const ids = new Set(tasks.map((t) => t.id));
  tasks = tasks.filter((t) => !t.parentId || !ids.has(t.parentId));

  const cmp = {
    default: (t) => t.order ?? 0,
    priority: (t) => t.priority,
    due: (t) => t.due?.date || '9999',
    added: (t) => -t.createdAt,
    name: (t) => t.content.toLowerCase(),
    duration: (t) => -(t.duration || 0),
    smart: null,
  }[state.ui.sortBy] ?? ((t) => t.order ?? 0);

  if (state.ui.sortBy === 'smart') {
    tasks = sortBy(tasks, (t) => -smartScore(t));
  } else tasks = sortBy(tasks, cmp);

  const g = state.ui.groupBy;
  if (ctx.isUpcoming) {
    const t0 = today();
    const byDate = byDay(tasks);
    const od = byDate.filter((t) => t.due.date < t0);
    const days = [...new Set(byDate.filter((t) => t.due.date >= t0).map((t) => t.due.date))];
    return [
      od.length ? { key: 'overdue', label: 'Overdue', tasks: od, meta: fmtDur(sum(od.map((t) => t.duration || 30))) } : null,
      ...days.map((d) => {
        const ts = byDate.filter((t) => t.due.date === d);
        return { key: d, date: d, label: dayLabel(d), tasks: ts, meta: fmtDur(sum(ts.map((t) => t.duration || 30))) };
      }),
    ].filter(Boolean);
  }
  if (ctx.isToday) {
    const od = tasks.filter(isOverdue);
    const rest = state.ui.sortBy === 'default' ? byDay(tasks.filter((t) => !isOverdue(t)), (t) => t.order ?? 0) : tasks.filter((t) => !isOverdue(t));
    return [
      od.length ? { key: 'overdue', label: 'Overdue', tasks: od, meta: fmtDur(sum(od.map((t) => t.duration || 30))) } : null,
      { key: 'today', label: `Today · ${MON[new Date().getMonth()]} ${new Date().getDate()}`, tasks: rest, meta: fmtDur(sum(rest.map((t) => t.duration || 30))) },
    ].filter(Boolean);
  }
  if (g === 'priority') return [1, 2, 3, 4].map((p) => ({ key: 'p' + p, label: `Priority ${p}`, dot: p < 4 ? `var(--p${p})` : null, tasks: tasks.filter((t) => t.priority === p) })).filter((x) => x.tasks.length);
  if (g === 'due') {
    const buckets = [
      ['overdue', 'Overdue', (t) => t.due?.date && t.due.date < today()],
      ['today', 'Today', (t) => t.due?.date === today()],
      ['tomorrow', 'Tomorrow', (t) => t.due?.date === addDays(today(), 1)],
      ['week', 'Next 7 days', (t) => t.due?.date && t.due.date > addDays(today(), 1) && dayDiff(t.due.date, today()) <= 7],
      ['later', 'Later', (t) => t.due?.date && dayDiff(t.due.date, today()) > 7],
      ['none', 'No date', (t) => !t.due?.date],
    ];
    return buckets.map(([key, label, fn]) => ({ key, label, tasks: tasks.filter(fn) })).filter((x) => x.tasks.length);
  }
  if (g === 'project') {
    return sortBy(Object.entries(groupBy(tasks, (t) => t.projectId)), ([id]) => getProject(id)?.order ?? 0)
      .map(([id, ts]) => ({ key: id, label: getProject(id)?.name || 'Unknown', dot: getProject(id)?.color, tasks: ts }));
  }
  if (g === 'label') {
    const out = [];
    for (const l of state.labels) { const ts = tasks.filter((t) => (t.labels || []).includes(l.name)); if (ts.length) out.push({ key: l.name, label: '@' + l.name, dot: l.color, tasks: ts }); }
    const none = tasks.filter((t) => !(t.labels || []).length);
    if (none.length) out.push({ key: '__none', label: 'No label', tasks: none });
    return out;
  }
  if (g === 'energy') {
    return [['deep', 'Deep focus'], ['social', 'Social'], ['light', 'Light / admin'], [null, 'Unclassified']]
      .map(([k, label]) => ({ key: k || 'none', label, tasks: tasks.filter((t) => (t.energy || null) === k) })).filter((x) => x.tasks.length);
  }
  // default: project sections
  if (ctx.sections?.length) {
    const out = [{ key: 'none', label: null, tasks: tasks.filter((t) => !t.sectionId) }];
    for (const s of ctx.sections) out.push({ key: s.id, label: s.name, section: s, tasks: tasks.filter((t) => t.sectionId === s.id) });
    return out;
  }
  return [{ key: 'all', label: null, tasks }];
}

/** A list that takes nothing in, and whose own order isn't by hand: a task picked up from it can only go back. */
const STAY = { accepts: () => false, reorder: false };

/** A day's tasks: in the order they were arranged by hand, then anything with a time by its time, then by priority. */
const byDay = (ts, last = (t) => t.priority) => sortBy(ts, (t) => t.due?.date || '', dayRank, (t) => t.due?.time || '99:99', last);

/** Put a task into a day at the position it was let go: the day's hand order is rewritten to match what was shown. */
const intoDay = (date, shown, said) => (id, { beforeId, afterId, same }) => {
  const t = getTask(id); if (!t) return;
  snapshot(same ? 'reorder' : 'reschedule');
  const ids = shown.map((x) => x.id).filter((x) => x !== id);
  const at = beforeId ? ids.indexOf(beforeId) : afterId ? ids.indexOf(afterId) + 1 : ids.length;
  ids.splice(at < 0 ? ids.length : at, 0, id);
  if (!same) t.due = { ...(t.due || {}), date };
  setDayOrder(date, ids);
  if (!same && said) toastUndo(said);
};

function smartScore(t) {
  let s = (4 - t.priority) * 20;
  if (t.due?.date) { const d = dayDiff(t.due.date, today()); s += d < 0 ? 120 : d === 0 ? 90 : Math.max(0, 50 - d * 4); }
  if (t.deadline) s += 20;
  if (isBlocked(t)) s -= 500;
  return s;
}

function sectionMenu(anchor, s) {
  return menu(anchor, [
    { label: 'Rename', icon: 'edit', onClick: async () => { const n = await promptDialog({ title: 'Rename section', value: s.name }); if (n) { s.name = n; save(); emit(); } } },
    { label: 'Delete section', icon: 'trash', danger: true, onClick: async () => {
      if (await confirmDialog({ title: `Delete “${s.name}”?`, message: 'Tasks in this section will move to the top of the project.', confirmLabel: 'Delete' })) { snapshot('delete section'); deleteSection(s.id); }
    } },
  ]);
}
/* What putting a task into a list group means, mirroring how buildGroups made the group. Every group is a target,
   so hovering the list a task came from always offers its old place back; a group that means nothing to move into
   (Overdue, a label, a search) takes only its own task back. In a project in manual order the position is kept;
   anywhere else the task re-sorts into the group after the drop. */
function dropFor(ctx, g) {
  const T = today();
  const set = (patch, said) => ({
    reorder: false,
    commit: (id) => {
      const t = getTask(id); if (!t) return;
      snapshot('move task');
      updateTask(id, typeof patch === 'function' ? patch(t) : patch);
      if (said) toastUndo(said);
    },
  });
  const onDate = (date, said) => set((t) => ({ due: date ? { ...(t.due || {}), date } : null }), said);
  if (ctx.showDone) return STAY;
  if (ctx.isUpcoming) return g.date ? { commit: intoDay(g.date, g.tasks, `Moved to ${dayLabel(g.date).split(' · ')[0]}`) } : STAY;
  if (ctx.isToday) {
    if (g.key !== 'today') return STAY;
    return state.ui.sortBy === 'default' ? { commit: intoDay(T, g.tasks, 'Moved to today') } : onDate(T, 'Moved to today');
  }
  const by = state.ui.groupBy;
  if (by === 'priority') return set({ priority: +g.key.slice(1) });
  if (by === 'energy') return set({ energy: g.key === 'none' ? null : g.key });
  if (by === 'due') {
    const date = { today: T, tomorrow: addDays(T, 1), none: null }[g.key];
    return date !== undefined ? onDate(date, date ? `Moved to ${g.label.toLowerCase()}` : 'Date removed') : STAY;
  }
  if (by === 'project') {
    return { reorder: false, commit: (id) => { snapshot('move task'); moveTask(id, { projectId: g.key, sectionId: null, parentId: null }); toastUndo(`Moved to ${g.label}`); } };
  }
  if (by === 'default' && ctx.projectId) {
    const manual = state.ui.sortBy === 'default';
    return {
      reorder: manual,
      commit: (id, { same, ...pos }) => {
        snapshot(same ? 'reorder' : 'move task');
        moveTask(id, { projectId: ctx.projectId, sectionId: g.section?.id ?? null, parentId: null, ...(manual ? pos : {}) });
      },
    };
  }
  return STAY;
}

/** "Today · Sep 30", "Tomorrow · Oct 1", "Friday · Oct 2". */
function dayLabel(d) {
  const diff = dayDiff(d, today());
  const name = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : DOW_FULL[parseYmd(d).getDay()];
  return `${name} · ${MON[parseYmd(d).getMonth()]} ${parseYmd(d).getDate()}`;
}

/* ============================ board view ============================ */
/** Upcoming as columns of days. Dropping a card on a day moves its date there, keeping any time. */
function renderUpcomingBoard(host, ctx) {
  const board = el('div', { class: 'board', dataset: { scroll: 'board:upcoming' } });
  host.append(board);
  const t0 = today();
  const days = Array.from({ length: 7 }, (_, i) => addDays(t0, i));
  const ids = new Set(ctx.tasks.map((t) => t.id));
  const roots = ctx.tasks.filter((t) => !t.parentId || !ids.has(t.parentId));
  const order = (ts) => byDay(ts);
  const cols = [
    { key: 'overdue', label: 'Overdue', tasks: roots.filter((t) => t.due.date < t0) },
    ...days.map((d) => ({ key: d, date: d, label: dayLabel(d), tasks: roots.filter((t) => t.due.date === d) })),
    { key: 'later', label: 'Later', tasks: roots.filter((t) => t.due.date > days[6]) },
  ];

  for (const c of cols) {
    if (c.key === 'overdue' && !c.tasks.length) continue;
    const tasks = order(c.tasks);
    const bodyEl = el('div', { class: 'col-body' });
    const col = el('div', { class: 'col' + (c.key === 'overdue' ? ' overdue' : '') },
      el('div', { class: 'col-head' }, el('span', {}, c.label), el('span', { class: 'ct' }, String(tasks.length)),
        el('span', { class: 'spacer' }),
        el('span', { class: 'ct' }, fmtDur(sum(tasks.map((t) => t.duration || 0))) || '')),
      bodyEl);
    for (const t of tasks) bodyEl.append(taskCard(t));
    if (c.date) bodyEl.append(addRow({ due: { date: c.date }, where: 'board' }));

    // Only real days take a drop: "Overdue" and "Later" have no single date to move a task to. A card stays where it
    // was put down: the day keeps that order.
    sortable(col, bodyEl, c.date ? { commit: intoDay(c.date, tasks, `Moved to ${c.label.split(' · ')[0]}`) } : STAY);
    board.append(col);
  }
}

export function renderBoard(host, ctx) {
  const board = el('div', { class: 'board', dataset: { scroll: 'board:' + (ctx.projectId || ctx.title) } });
  host.append(board);
  const sections = [{ id: null, name: 'No section' }, ...(ctx.sections || [])];

  for (const s of sections) {
    const tasks = sortBy(ctx.tasks.filter((t) => (t.sectionId || null) === s.id && !t.parentId), (t) => t.order);
    if (!tasks.length && s.id === null && ctx.sections?.length) continue;
    const col = el('div', { class: 'col' });
    const bodyEl = el('div', { class: 'col-body' });
    col.append(el('div', { class: 'col-head' }, el('span', {}, s.name), el('span', { class: 'ct' }, String(tasks.length)),
      el('span', { class: 'spacer' }),
      el('span', { class: 'ct' }, fmtDur(sum(tasks.map((t) => t.duration || 0))) || ''),
      s.id ? el('button', { class: 'iconbtn sm', onClick: (e) => sectionMenu(e.currentTarget, s) }, icon('more')) : null),
      bodyEl);
    for (const t of tasks) bodyEl.append(taskCard(t));
    bodyEl.append(addRow({ projectId: ctx.projectId, sectionId: s.id, where: 'board' }));

    sortable(col, bodyEl, {
      commit: (id, { same, ...pos }) => { snapshot(same ? 'reorder' : 'move task'); moveTask(id, { projectId: ctx.projectId, sectionId: s.id, parentId: null, ...pos }); },
    });
    board.append(col);
  }

  board.append(el('button', {
    class: 'col add-col',
    onClick: async () => { const n = await promptDialog({ title: 'New section', label: 'Name' }); if (n && ctx.projectId) addSection(ctx.projectId, n); },
  }, '+ Add section'));
}
