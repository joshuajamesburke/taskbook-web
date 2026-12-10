/* ---------------------------------------------------------------
   sidebar.js — navigation: views, favourites, projects, labels, filters.
   --------------------------------------------------------------- */
import { el, $, clear, icon, colorOf, logoMark, today } from '../util.js';
import {
  state, getTask, counts, projectTree, subprojects, inbox, addProject, updateProject, deleteProject,
  addFilter, deleteFilter, deleteLabel, save, emit, snapshot, projectFamilyTasks, moveTask,
} from '../store.js';
import { menu, modal, confirmDialog, promptDialog, colorPicker, toastUndo } from './shell.js';
import { dropZone } from './drag.js';
import { openAI } from './aipanel.js';
import { incomingConnected } from './incoming.js';
import { tourCard } from './tour.js';
import { saveCard } from './save.js';
import { runFilter, validateFilter, FILTER_EXAMPLES } from '../filters.js';

export function renderSidebar(host) {
  clear(host);
  const c = counts();
  const v = state.ui.view;
  const is = (type, id) => v.type === type && (id === undefined || v.id === id);
  const go = (view) => {
    state.ui.view = view; state.ui.selectedTask = null;
    if (window.matchMedia('(max-width:900px)').matches) state.ui.drawer = false;
    emit();
  };

  host.append(el('div', { class: 'sb-head' },
    el('div', { class: 'logo' }, logoMark(24), el('span', {}, 'Taskbook')),
    el('button', { class: 'iconbtn', title: 'Search  (⌘K)', onClick: () => import('./cmdk.js').then((m) => m.openCmdK()) }, icon('search')),
    el('button', { class: 'iconbtn', title: 'Settings', onClick: () => import('./settings.js').then((m) => m.openSettings()) }, icon('settings')),
  ));

  host.append(el('div', { class: 'sb-add' },
    el('button', { class: 'btn primary lg block', onClick: () => import('./cmdk.js').then((m) => m.openQuickAdd()) },
      icon('plus'), el('span', { class: 'spacer' }, 'Add task'), el('span', { class: 'kbd' }, 'Q'))));

  /* ---------------- core views ---------------- */
  const nav = el('div', { class: 'sb-section' });
  nav.append(
    item({ ico: 'inbox', name: 'Inbox', count: c.inbox, active: is('inbox'), onClick: () => go({ type: 'inbox' }), dropProject: inbox()?.id }),
    item({ ico: 'calendar', name: 'Today', count: c.today, hot: c.overdue > 0, active: is('today'), onClick: () => go({ type: 'today' }) }),
    item({ ico: 'upcoming', name: 'Upcoming', count: c.upcoming, active: is('upcoming'), onClick: () => go({ type: 'upcoming' }) }),
    // only once there is something to bring in, so it isn't one more row for everyone else
    ...(state.incoming.items.length || incomingConnected()
      ? [item({ ico: 'incoming', name: 'Incoming', count: state.incoming.items.length, active: is('incoming'), onClick: () => go({ type: 'incoming' }) })] : []),
    item({ ico: 'compass', name: 'Planner', active: is('planner'), onClick: () => go({ type: 'planner' }) }),
    item({ ico: 'trending', name: 'Insights', active: is('stats'), onClick: () => go({ type: 'stats' }) }),
    item({ ico: 'check', name: 'Completed', active: is('completed'), onClick: () => go({ type: 'completed' }) }),
    item({ ico: 'dailyBrief', name: 'Daily brief', onClick: () => openAI('brief') }),
  );
  host.append(nav);
  const trial = saveCard();                // a trial's work is in this browser only until it is saved
  if (trial) host.append(trial);
  const tour = tourCard();                 // a new account's six things to try in Assist, until they're done or hidden
  if (tour) host.append(tour);

  /* ---------------- favourites ---------------- */
  const favs = [...state.projects.filter((p) => p.favorite && !p.archived), ...state.filters.filter((f) => f.favorite), ...state.labels.filter((l) => l.favorite)];
  if (favs.length) {
    const sec = el('div', { class: 'sb-section' }, el('div', { class: 'sb-label' }, 'Favourites'));
    for (const f of favs) {
      if (f.query !== undefined) sec.append(item({ glyph: '◆', color: f.color, name: f.name, count: runFilter(f.query).length, active: is('filter', f.id), onClick: () => go({ type: 'filter', id: f.id }) }));
      else if (f.name !== undefined && state.labels.includes(f)) sec.append(item({ glyph: '◆', color: f.color, name: f.name, active: is('label', f.name), onClick: () => go({ type: 'label', id: f.name }) }));
      else sec.append(item({ glyph: '◆', color: f.color, name: f.name, count: projectFamilyTasks(f.id).length, active: is('project', f.id), onClick: () => go({ type: 'project', id: f.id }), dropProject: f.id }));
    }
    host.append(sec);
  }

  /* ---------------- projects ---------------- */
  const projSec = el('div', { class: 'sb-section' },
    el('div', { class: 'sb-label' }, el('span', {}, 'Projects'), el('span', { class: 'spacer' }),
      el('button', { class: 'iconbtn xs', title: 'New project', onClick: () => projectModal() }, icon('plus'))));
  const walk = (pid, depth) => {
    for (const p of projectTree(pid)) {
      const kids = subprojects(p.id);
      const open = state.ui.collapsed[p.id] !== true;
      projSec.append(item({
        glyph: '#', color: p.color, sub: true, name: p.name, depth, count: projectFamilyTasks(p.id).length,
        active: is('project', p.id), onClick: () => go({ type: 'project', id: p.id }),
        twisty: kids.length ? { open, onClick: () => { state.ui.collapsed[p.id] = open; save(); emit(); } } : null,
        onMenu: (e) => projectMenuFor(e, p), dropProject: p.id,
      }));
      if (kids.length && open) walk(p.id, depth + 1);
    }
  };
  walk(null, 0);
  if (!projectTree(null).length) projSec.append(el('div', { class: 'sb-empty' }, 'No projects yet.'));
  host.append(projSec);

  /* ---------------- labels ---------------- */
  if (state.labels.length) {
    const open = state.ui.collapsed.__labels !== true;
    const sec = el('div', { class: 'sb-section' },
      el('div', { class: 'sb-label clickable', onClick: () => { state.ui.collapsed.__labels = open; save(); emit(); } },
        el('span', { class: 'twisty' + (open ? ' open' : '') }, icon('chevronRight')), el('span', {}, 'Labels')));
    if (open) {
      const pills = el('div', { class: 'sb-pills' });
      for (const l of state.labels) {
        const n = state.tasks.filter((t) => !t.completed && (t.labels || []).includes(l.name)).length;
        const pill = el('button', {
          class: 'pill-lab' + (is('label', l.name) ? ' active' : ''),
          onClick: () => go({ type: 'label', id: l.name }),
        }, el('span', { class: 'dot sm', style: { background: colorOf(l.color) } }), l.name,
          n ? el('span', { class: 'ct' }, String(n)) : null);
        pill.addEventListener('contextmenu', (e) => { e.preventDefault(); labelMenuFor(e, l); });
        pills.append(pill);
      }
      sec.append(pills);
    }
    host.append(sec);
  }

  /* ---------------- filters ---------------- */
  const open = state.ui.collapsed.__filters !== true;
  const fsec = el('div', { class: 'sb-section' },
    el('div', { class: 'sb-label' },
      el('span', { class: 'twisty' + (open ? ' open' : ''), onClick: () => { state.ui.collapsed.__filters = open; save(); emit(); } }, icon('chevronRight')),
      el('span', { class: 'clickable', onClick: () => { state.ui.collapsed.__filters = open; save(); emit(); } }, 'Filters'),
      el('span', { class: 'spacer' }),
      el('button', { class: 'iconbtn xs', title: 'New filter', onClick: () => filterModal() }, icon('plus'))));
  if (open) for (const f of state.filters) {
    fsec.append(item({ glyph: '◆', color: f.color, sub: true, name: f.name, count: runFilter(f.query).length, active: is('filter', f.id), onClick: () => go({ type: 'filter', id: f.id }), onMenu: (e) => filterMenuFor(e, f) }));
  }
  host.append(fsec);

}

/* ------------------------------ row ------------------------------ */
function item({ ico, glyph, color, name, count, hot, active, assist, sub, onClick, depth = 0, twisty, onMenu, dropProject }) {
  const node = el('button', {
    type: 'button',
    class: 'sb-item' + (active ? ' active' : '') + (assist ? ' assist' : '') + (sub ? ' sub' : ''),
    style: depth ? { paddingLeft: 10 + depth * 16 + 'px' } : null,
    'aria-current': active ? 'page' : null,
    onClick,
  });
  if (twisty) node.append(el('span', {
    class: 'twisty' + (twisty.open ? ' open' : ''),
    onClick: (e) => { e.stopPropagation(); twisty.onClick(); },
  }, icon('chevronRight')));
  else if (depth) node.append(el('span', { class: 'twisty-gap' }));
  node.append(glyph
    ? el('span', { class: 'glyph', style: { color: colorOf(color) } }, glyph)
    : el('span', { class: 'ico' }, icon(ico || 'hash')));
  node.append(el('span', { class: 'nm' }, name));
  if (count) node.append(el('span', { class: 'ct' + (hot ? ' hot' : '') }, String(count)));
  if (onMenu) {
    node.append(el('span', { class: 'row-act' },
      el('button', { class: 'iconbtn xs', onClick: (e) => { e.stopPropagation(); onMenu(e); } }, icon('more'))));
    node.addEventListener('contextmenu', (e) => { e.preventDefault(); onMenu(e); });
  }
  if (dropProject) {
    dropZone(node, {
      accepts: (id) => getTask(id)?.projectId !== dropProject,
      drop: (id) => { snapshot('move task'); moveTask(id, { projectId: dropProject, sectionId: null, parentId: null }); toastUndo(`Moved to ${name}`); },
    });
  }
  return node;
}

/* ------------------------------ menus ------------------------------ */
function projectMenuFor(anchor, p) {
  return menu(anchor, [
    { label: 'Edit project', icon: 'edit', onClick: () => projectModal(p) },
    { label: p.favorite ? 'Remove from favourites' : 'Add to favourites', icon: 'star', onClick: () => { updateProject(p.id, { favorite: !p.favorite }); } },
    { sep: true },
    { label: 'Review this plan', icon: 'shield', onClick: () => openAI('critique', { projectId: p.id }) },
    { label: 'Break into phases', icon: 'assist', onClick: () => openAI('decomposeProject', { projectId: p.id }) },
    { label: 'Time-block the project', icon: 'zap', onClick: () => openAI('schedule', { projectId: p.id }) },
    { sep: true },
    { label: 'Add sub-project', icon: 'plus', onClick: () => projectModal(null, p.id) },
    { label: 'Add section', icon: 'layers', onClick: async () => { const n = await promptDialog({ title: 'New section', label: 'Section name' }); if (n) { const { addSection } = await import('../store.js'); addSection(p.id, n); } } },
    { sep: true },
    { label: p.archived ? 'Unarchive' : 'Archive', icon: 'archive', onClick: () => updateProject(p.id, { archived: !p.archived }) },
    { label: 'Delete project', icon: 'trash', danger: true, onClick: async () => {
      const n = projectFamilyTasks(p.id, { includeDone: true }).length;
      if (await confirmDialog({ title: `Delete “${p.name}”?`, message: `${n} task${n === 1 ? '' : 's'} and every sub-project will be deleted. This cannot be undone from here.`, confirmLabel: 'Delete', danger: true })) {
        snapshot('delete project'); deleteProject(p.id); toastUndo('Project deleted');
      }
    } },
  ]);
}
function labelMenuFor(anchor, l) {
  return menu(anchor, [
    { label: l.favorite ? 'Remove from favourites' : 'Add to favourites', icon: 'star', onClick: () => { l.favorite = !l.favorite; save(); emit(); } },
    { label: 'Rename', icon: 'edit', onClick: async () => {
      const n = await promptDialog({ title: 'Rename label', value: l.name });
      if (n) { snapshot('rename label'); state.tasks.forEach((t) => { t.labels = (t.labels || []).map((x) => (x === l.name ? n : x)); }); l.name = n; save(); emit(); } } },
    { sep: true },
    { label: 'Delete', icon: 'trash', danger: true, onClick: () => { snapshot('delete label'); deleteLabel(l.name); toastUndo('Label deleted'); } },
  ]);
}
function filterMenuFor(anchor, f) {
  return menu(anchor, [
    { label: 'Edit filter', icon: 'edit', onClick: () => filterModal(f) },
    { label: f.favorite ? 'Remove from favourites' : 'Add to favourites', icon: 'star', onClick: () => { f.favorite = !f.favorite; save(); emit(); } },
    { sep: true },
    { label: 'Delete', icon: 'trash', danger: true, onClick: () => { snapshot('delete filter'); deleteFilter(f.id); toastUndo('Filter deleted'); } },
  ]);
}

/* ------------------------------ modals ------------------------------ */
export function projectModal(existing, parentId = null) {
  let color = existing?.color || 'indigo';
  const name = el('input', { class: 'inp', value: existing?.name || '', placeholder: 'Project name' });
  const goal = el('textarea', { class: 'inp', value: existing?.goal || '', placeholder: 'What does success look like? The reviewer reads this — vague goals get flagged.', rows: 3 });
  const deadline = el('input', { class: 'inp', type: 'date', value: existing?.deadline || '' });
  const view = el('div');
  let viewVal = existing?.view || 'list';
  const drawView = () => view.replaceChildren(...['list', 'board', 'calendar'].map((v) => el('button', {
    class: 'btn sm' + (v === viewVal ? ' primary' : ' ghost'), onClick: () => { viewVal = v; drawView(); },
  }, icon(v === 'list' ? 'list' : v === 'board' ? 'board' : 'calendar'), v)));
  drawView();

  const m = modal({
    title: existing ? 'Edit project' : 'New project', icon: 'hash',
    body: el('div', {},
      el('div', { class: 'field' }, el('label', {}, 'Name'), name),
      el('div', { class: 'field' }, el('label', {}, 'Goal / definition of done'), goal,
        el('div', { class: 'hint' }, 'Optional, but the plan review uses it — a project with no stated goal gets flagged, and one written as “improve things” gets flagged harder.')),
      el('div', { class: 'field' }, el('label', {}, 'Deadline'), deadline,
        el('div', { class: 'hint' }, 'Setting this turns on capacity and critical-path checking for the project.')),
      el('div', { class: 'field' }, el('label', {}, 'Colour'), colorPicker(color, (c) => { color = c; })),
      el('div', { class: 'field' }, el('label', {}, 'Default view'), view),
    ),
    footer: [
      el('button', { class: 'btn ghost', onClick: () => m.close() }, 'Cancel'),
      el('button', { class: 'btn primary', onClick: () => {
        const n = name.value.trim(); if (!n) { name.focus(); return; }
        const data = { name: n, color, goal: goal.value.trim(), deadline: deadline.value || null, view: viewVal };
        if (existing) updateProject(existing.id, data);
        else { const p = addProject({ ...data, parentId }); state.ui.view = { type: 'project', id: p.id }; emit(); }
        m.close();
      } }, existing ? 'Save' : 'Create'),
    ],
  });
}

export function filterModal(existing) {
  let color = existing?.color || 'indigo';
  const name = el('input', { class: 'inp', value: existing?.name || '', placeholder: 'Filter name' });
  const query = el('textarea', { class: 'inp mono', value: existing?.query || '', placeholder: 'today | overdue', rows: 2, spellcheck: 'false' });
  const preview = el('div', { class: 'hint' });
  const check = () => {
    const r = validateFilter(query.value);
    preview.textContent = r.ok ? `Matches ${r.count} task${r.count === 1 ? '' : 's'}` : `Could not parse: ${r.error}`;
    preview.className = 'hint' + (r.ok ? '' : ' critical');
  };
  query.addEventListener('input', check); setTimeout(check, 0);

  const examples = el('div', { class: 'examples' },
    ...FILTER_EXAMPLES.map((e) => el('button', {
      class: 'example', onClick: () => { query.value = e.q; check(); },
    }, el('code', { class: 'example-q' }, e.q),
      el('div', { class: 'hint' }, e.d))));

  const m = modal({
    title: existing ? 'Edit filter' : 'New filter', icon: 'filter', wide: true,
    body: el('div', {},
      el('div', { class: 'field' }, el('label', {}, 'Name'), name),
      el('div', { class: 'field' }, el('label', {}, 'Query'), query, preview),
      el('div', { class: 'field' }, el('label', {}, 'Colour'), colorPicker(color, (c) => { color = c; })),
      el('div', { class: 'field' }, el('label', {}, 'Examples'), examples),
      el('div', { class: 'hint syntax' },
        'Operators: ', kbd('&'), ' and · ', kbd('|'), ' or · ', kbd('!'), ' not · ', kbd('( )'), ' grouping. ',
        'Atoms: ', kbd('today'), ' ', kbd('overdue'), ' ', kbd('7 days'), ' ', kbd('p1'), ' ', kbd('#Project'), ' ', kbd('##Project'), ' (with sub-projects) ', kbd('@label'), ' ', kbd('/Section'), ' ', kbd('no date'), ' ', kbd('no label'), ' ', kbd('recurring'), ' ', kbd('subtask'), ' ', kbd('blocked'), ' ', kbd('blocking'), ' ', kbd('search: text'), ' ', kbd('due before: friday'), ' ', kbd('deadline: +7 days'), ' ', kbd('duration > 120'), '.'),
    ),
    footer: [
      el('button', { class: 'btn ghost', onClick: () => m.close() }, 'Cancel'),
      el('button', { class: 'btn primary', onClick: () => {
        const n = name.value.trim() || 'Filter';
        if (existing) { Object.assign(existing, { name: n, query: query.value, color }); save(); emit(); }
        else { const f = addFilter({ name: n, query: query.value, color }); state.ui.view = { type: 'filter', id: f.id }; emit(); }
        m.close();
      } }, existing ? 'Save' : 'Create'),
    ],
  });
}
const kbd = (t) => el('span', { class: 'kbd' }, t);
