/* ---------------------------------------------------------------
   Every screen of a full workspace, in a real browser · integration, black-box

   The demo workspace (what taskbook.demo() loads, the same one the landing
   page's numbers come from) opened in headless Chrome and walked through
   the way someone exploring the app would: every view in every layout,
   the sort and group menus, a task's details and each of its pickers, the
   keyboard, the command palette, Settings page by page, every / command
   with the fixes its plan review offers, Incoming, dragging a task, and
   the /metrics dashboard. Each step checks what is on screen; the last
   test checks that none of it threw.
   --------------------------------------------------------------- */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openApp, hasChrome } from './browser.mjs';

const skip = hasChrome() ? false : 'Chrome is not installed here';
let app;

/* Helpers the page keeps for the tests: the app's own modules (the same instances the page runs, since they share
   the URL), and a way to wait for the next frame's redraw. */
const PAGE = `(async () => {
  const load = (p) => import(p);
  window.T = {
    views: await load('/src/ui/views.js'), detail: await load('/src/ui/detail.js'), pickers: await load('/src/ui/pickers.js'),
    task: await load('/src/ui/task.js'), shell: await load('/src/ui/shell.js'), settings: await load('/src/ui/settings.js'),
    cmdk: await load('/src/ui/cmdk.js'), ai: await load('/src/ui/aipanel.js'), store: await load('/src/store.js'),
    sidebar: await load('/src/ui/sidebar.js'), incoming: await load('/src/incoming.js'), fix: await load('/src/ui/fixmodals.js'),
    frame: () => new Promise((r) => setTimeout(r, 60)),
    go: async (view, extra = {}) => { Object.assign(taskbook.state.ui, { view, ...extra }); taskbook.emit(); await T.frame(); },
    title: () => document.querySelector('.page-title, .crumb strong, .pl-title, .st-title, h1')?.textContent || '',
    find: (content) => taskbook.state.tasks.find((t) => t.content.startsWith(content)),
    menuItems: () => [...document.querySelectorAll('.menu .mi')].map((n) => n.textContent),
    // the item whose own label is exactly this, else the first that contains it ("Estimate" isn't "Estimate & time-block")
    clickItem: async (text) => {
      const all = [...document.querySelectorAll('.menu .mi')];
      const n = all.find((x) => x.children[1]?.textContent === text) || all.find((x) => x.textContent.includes(text));
      if (!n) return false; n.click(); await T.frame(); return true;
    },
    closeAll: async () => {
      T.shell.closeMenu();
      for (let i = 0; i < 10 && T.shell.hasModal(); i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await T.frame();
    },
  };
  return true;
})()`;

before(async () => {
  if (skip) return;
  app = await openApp();
  await app.go('/privacy');                                // the origin's storage, before anything of the app's has loaded
  await app.signIn('explorer@example.com');
  // an account that has done the guided start, on the on-device engine, so nothing here waits on a model
  await app.ev(`localStorage.setItem('taskbook.v1', JSON.stringify({ settings: { onboarded: true, aiMode: 'local', aiModeChosen: true, tour: { done: [], hidden: true }, metrics: false } })); true`);
  await app.go('/app');
  await app.until('!!window.taskbook && !document.body.classList.contains("gated")');
  await app.ev('taskbook.demo(); true');
  await app.ev(PAGE);
});
after(async () => { await app?.close(); });

test('the demo workspace opens on Today, with its overdue work first', { skip, timeout: 30000 }, async () => {
  await app.ev("T.go({ type: 'today' })");
  await app.until("document.querySelector('.page-title')?.textContent.startsWith('Today')");
  const rows = await app.ev("document.querySelectorAll('#view .task').length");
  assert.ok(rows >= 5, `Today lists the demo's dated work (${rows} rows)`);
  assert.ok(await app.ev("!!document.querySelector('#view .mi.due[data-tone=\"overdue\"]')"), 'something overdue is coloured as overdue');
});

test('every view and every layout draws', { skip, timeout: 60000 }, async () => {
  const seen = await app.ev(`(async () => {
    const s = taskbook.state, out = {};
    for (const type of ['inbox', 'today', 'upcoming', 'completed', 'planner', 'stats', 'incoming']) {
      await T.go({ type }); out[type] = document.querySelector('#view').childElementCount;
    }
    for (const layout of ['list', 'board', 'calendar']) {
      s.ui.layout.upcoming = layout; await T.go({ type: 'upcoming' });
      out['upcoming-' + layout] = document.querySelector('#view').childElementCount;
      if (layout === 'calendar') for (const r of ['day', 'week', 'month']) { s.ui.calRange = r; taskbook.emit(); await T.frame(); out['cal-' + r] = document.querySelector('#view .cal')?.textContent.length || 0; }
    }
    for (const p of s.projects) for (const layout of ['list', 'board', 'calendar']) {
      s.ui.layout[p.id] = layout; await T.go({ type: 'project', id: p.id });
      out[p.name + '-' + layout] = document.querySelector('#view').childElementCount;
    }
    for (const l of s.labels) { await T.go({ type: 'label', id: l.name }); out['@' + l.name] = document.querySelectorAll('#view .task').length; }
    for (const f of s.filters) { await T.go({ type: 'filter', id: f.id }); out['filter ' + f.name] = document.querySelectorAll('#view .task').length; }
    await T.go({ type: 'project', id: 'nope' }); out.missing = T.title();
    return out;
  })()`);
  const empty = Object.entries(seen).filter(([k, n]) => k !== 'missing' && !k.startsWith('@') && !k.startsWith('filter') && !n);
  assert.deepEqual(empty, [], 'no view came out blank');
  assert.equal(seen.missing, 'Project not found');
  assert.ok(Object.keys(seen).some((k) => k.startsWith('@')), 'the demo has labels to visit');
});

test('sorting and grouping a project rearranges it without losing a task', { skip, timeout: 60000 }, async () => {
  const counts = await app.ev(`(async () => {
    const s = taskbook.state, work = s.projects.find((p) => p.name === 'Q3 Report');
    s.ui.layout[work.id] = 'list'; await T.go({ type: 'project', id: work.id });
    const out = [];
    for (const sortBy of ['default', 'priority', 'due', 'added', 'name', 'duration', 'smart'])
      for (const groupBy of ['default', 'priority', 'due', 'project', 'label', 'energy']) {
        Object.assign(s.ui, { sortBy, groupBy }); taskbook.emit(); await T.frame();
        out.push(document.querySelectorAll('#view .task').length);
      }
    for (const type of ['today', 'upcoming', 'inbox']) for (const groupBy of ['priority', 'project', 'label']) { s.ui.groupBy = groupBy; await T.go({ type }); }
    Object.assign(s.ui, { sortBy: 'default', groupBy: 'default' }); taskbook.emit(); await T.frame();
    return out;
  })()`);
  assert.equal(new Set(counts).size, 1, `the same tasks in every arrangement (${[...new Set(counts)]})`);
  assert.ok(counts[0] > 0);
});

test('the topbar\'s menus offer their choices and carry them out', { skip, timeout: 30000 }, async () => {
  const r = await app.ev(`(async () => {
    const s = taskbook.state, p = s.projects.find((x) => x.name === 'Q3 Report');
    await T.go({ type: 'project', id: p.id });
    document.querySelector('#topbar .iconbtn[title="Sort & group"]').click(); await T.frame();
    const sort = T.menuItems(); await T.clickItem('Priority');
    const sorted = s.ui.sortBy;
    document.querySelector('#topbar .iconbtn[title="View options"]').click(); await T.frame();
    const view = T.menuItems(); await T.clickItem('Show completed');
    const shown = s.settings.showCompleted;
    document.querySelector('#topbar .iconbtn[title="View options"]').click(); await T.frame(); await T.clickItem('Hide completed');
    document.querySelector('#topbar .iconbtn[title="View options"]').click(); await T.frame(); await T.clickItem('Edit project');
    const editing = !!document.querySelector('.modal');
    await T.closeAll();
    document.querySelector('#topbar .iconbtn[title="Toggle sidebar (M)"]').click(); await T.frame();
    const collapsed = s.ui.sidebarCollapsed;
    document.querySelector('#topbar .iconbtn[title="Toggle sidebar (M)"]').click(); await T.frame();
    s.ui.sortBy = 'default'; taskbook.emit();
    return { sort, sorted, view, shown, editing, collapsed };
  })()`);
  assert.ok(r.sort.includes('Smart (urgency)') && r.sort.includes('Energy'));
  assert.equal(r.sorted, 'priority');
  assert.ok(r.view.includes('Edit project') && r.view.includes('Review this plan'));
  assert.equal(r.shown, true);
  assert.equal(r.editing, true, 'Edit project opens the project dialog');
  assert.equal(r.collapsed, true);
});

test('a task\'s details panel opens, and every picker in its menu changes the task', { skip, timeout: 60000 }, async () => {
  const r = await app.ev(`(async () => {
    const s = taskbook.state;
    const t = s.tasks.find((x) => !x.completed && !x.parentId && x.due);
    await T.go({ type: 'today' });
    T.detail.openDetail(t.id); taskbook.emit(); await T.frame();
    const panel = document.querySelector('#detail')?.textContent || '';
    const anchor = document.querySelector('#view .task') || document.body;
    const before = JSON.stringify(t);
    const pick = async (label, choose) => {
      T.task.taskMenu(anchor, T.store.getTask(t.id)); await T.frame();
      await T.clickItem(label); await T.frame();
      const items = T.menuItems();
      if (choose) await T.clickItem(choose); else T.shell.closeMenu();
      await T.frame();
      return items;
    };
    const due = await pick('Due date', 'Tomorrow');
    const prio = await pick('Priority', 'Priority 1');
    const labels = await pick('Labels', null);
    const est = await pick('Estimate', '1h');
    const energy = await pick('Energy', 'Deep');
    const deps = await pick('Waits on', null);
    const proj = await pick('Move to project', 'Inbox');
    const dl = await pick('Deadline', 'Next week');
    T.task.taskMenu(anchor, T.store.getTask(t.id)); await T.frame(); await T.clickItem('Duplicate');
    T.task.taskMenu(anchor, T.store.getTask(t.id)); await T.frame(); await T.clickItem('Add sub-task');
    T.task.taskMenu(anchor, T.store.getTask(t.id)); await T.frame(); await T.clickItem('Postpone to tomorrow');
    const after = T.store.getTask(t.id);
    // and the picker's own calendar and repeat menus
    T.pickers.datePickerMenu(anchor, after.due, () => {}); await T.frame();
    const dateMenu = T.menuItems(); T.shell.closeMenu();
    T.pickers.recurrenceMenu(anchor, null, () => {}); await T.frame();
    const repeat = T.menuItems(); await T.clickItem('Every weekday');
    document.body.append(T.pickers.miniCalendar(after.due.date, () => {}));
    T.detail.closeDetail(); await T.frame();
    return { panel: panel.length, changed: before !== JSON.stringify(after), due, prio, labels, est, energy, deps, proj, dl, dateMenu, repeat, after };
  })()`);
  assert.ok(r.panel > 20, 'the details panel shows the task');
  assert.ok(r.changed);
  assert.ok(r.due.some((x) => x.includes('Tomorrow')));
  assert.equal(r.after.priority, 1);
  assert.equal(r.after.duration, 60);
  assert.ok(r.prio.length >= 4 && r.est.length >= 4 && r.energy.length >= 2 && r.proj.length >= 2);
  assert.ok(r.repeat.some((x) => /weekday/i.test(x)));
});

test('the details panel edits a task in place', { skip, timeout: 30000 }, async () => {
  const r = await app.ev(`(async () => {
    const s = taskbook.state;
    const t = s.tasks.find((x) => !x.completed && x.dependsOn?.length) || s.tasks.find((x) => !x.completed);
    T.detail.openDetail(t.id, { editTitle: true }); taskbook.emit(); await T.frame();
    const d = document.querySelector('#detail');
    const buttons = [...d.querySelectorAll('button')].map((b) => b.textContent.trim()).filter(Boolean);
    // every button in the panel that opens a menu, opened and closed again
    for (const b of [...d.querySelectorAll('.btn, .d-row button')].slice(0, 30)) {
      if (/delete|complete|close/i.test(b.title + b.textContent)) continue;
      b.click(); await T.frame(); T.shell.closeMenu(); await T.closeAll();
    }
    const desc = d.querySelector('textarea');
    if (desc) { desc.value = 'Notes written in the details panel'; desc.dispatchEvent(new Event('input', { bubbles: true })); desc.dispatchEvent(new Event('change', { bubbles: true })); desc.dispatchEvent(new Event('blur')); }
    await T.frame();
    T.detail.closeDetail(); await T.frame();
    return { buttons: buttons.length, open: !!document.querySelector('#detail .d-title, #detail textarea') };
  })()`);
  assert.ok(r.buttons >= 5, `the panel has its controls (${r.buttons})`);
});

test('the keyboard moves between tasks and changes the selected one', { skip, timeout: 30000 }, async () => {
  // nothing left open by the tests before, or the keys go to it
  await app.ev("(async () => { await T.closeAll(); await T.go({ type: 'today' }, { selectedTask: null, aiPanel: null }); document.activeElement?.blur(); return true; })()");
  assert.equal(await app.ev('T.shell.hasModal()'), false);
  const press = (k) => app.key(null, k);
  await press('j'); await press('j'); await press('k');
  const sel = await app.ev('taskbook.state.ui.selectedTask');
  assert.ok(sel, 'J and K select a task');
  await press('p'); await press('2');
  assert.equal(await app.ev(`taskbook.state.tasks.find((t) => t.id === '${sel}').priority`), 2, 'P then 2 sets priority 2');
  await press('1');
  await press('t'); await app.ev('T.shell.closeMenu(); true');
  await press('l'); await app.ev('T.shell.closeMenu(); true');
  await press('Enter'); await app.until('!!taskbook.state.ui.selectedTask');
  await press('Escape');
  for (const [g, view] of [['t', 'today'], ['i', 'inbox'], ['u', 'upcoming'], ['p', 'planner'], ['s', 'stats'], ['c', 'completed'], ['n', 'incoming']]) {
    await press('g'); await press(g);
    assert.equal(await app.ev('taskbook.state.ui.view.type'), view, `G then ${g.toUpperCase()}`);
  }
  await press('?');
  await app.until("!!document.querySelector('.modal')");
  assert.match(await app.ev("document.querySelector('.modal').textContent"), /Quick add task/);
  await press('Escape');
  await press('m'); await press('m');
  await app.ev("T.go({ type: 'today' }); true");
  await press('e');                                             // completes the selected task, with a beat to take it back
  await press('z');
  await app.ev("T.shell.closeMenu(); taskbook.state.ui.aiPanel = null; taskbook.emit(); true");
});

test('regression: A in a project opens Assist without reviewing the plan; /review still does', { skip, timeout: 30000 }, async () => {
  await app.ev(`(async () => {
    await T.closeAll();
    await T.go({ type: 'project', id: taskbook.state.projects.find((p) => p.name === 'Atlas Launch').id }, { selectedTask: null, aiPanel: null });
    document.activeElement?.blur(); return true;
  })()`);
  const said = () => app.ev('taskbook.state.chat.threads.reduce((n, t) => n + t.messages.length, 0)');
  const before = await said();
  await app.key(null, 'a');
  await app.until("!!document.querySelector('.ai-panel textarea')");
  await new Promise((r) => setTimeout(r, 400));                 // a review would have written its turn by now
  assert.equal(await said(), before, 'nothing was asked on their behalf');
  assert.equal(await app.ev("document.activeElement === document.querySelector('.ai-panel textarea')"), true, 'and it is ready to type in');
  await app.ev("T.ai.openAI('/review', { projectId: taskbook.state.ui.view.id }); true");
  await app.until(`taskbook.state.chat.threads.reduce((n, t) => n + t.messages.length, 0) > ${before}`);
  await app.ev("T.shell.closeMenu(); taskbook.state.ui.aiPanel = null; taskbook.emit(); true");
});

test('the command palette searches tasks, views and commands', { skip, timeout: 30000 }, async () => {
  const r = await app.ev(`(async () => {
    T.cmdk.openCmdK(''); await T.frame();
    const box = document.querySelector('.cmdk input, .cmdk .ci');
    const results = {};
    for (const q of ['', 'report', 'today', '>settings', '#Work', '@', 'p1', 'zzzz-nothing']) {
      box.value = q; box.dispatchEvent(new Event('input', { bubbles: true })); await T.frame();
      results[q] = document.querySelectorAll('.cmdk .res .r').length;
    }
    box.value = 'report'; box.dispatchEvent(new Event('input', { bubbles: true })); await T.frame();
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await T.frame();
    await T.closeAll();
    // quick add with every kind of token the parser reads
    T.cmdk.openQuickAdd({}); await T.frame();
    const qa = document.querySelector('.cmdk.quickadd .ci');
    qa.focus();
    // a #project or @label still being typed at the end offers completions, which Enter would pick, so they come first
    qa.value = 'Draft the budget memo #Work @deep tomorrow at 2pm for 90m every other friday p2';
    qa.dispatchEvent(new Event('input', { bubbles: true })); await T.frame();
    const pills = [...document.querySelectorAll('.cmdk.quickadd .parsed .pill')].map((n) => n.textContent);
    qa.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await T.frame();
    await T.closeAll();
    return { results, pills, made: !!T.find('Draft the budget memo') };
  })()`);
  assert.ok(r.results.report > 0, 'searching finds the demo\'s report tasks');
  assert.deepEqual(r.pills.slice(0, 3), ['Tomorrow, 2 PM', '↻ every other friday', 'P2'], 'quick add shows what it understood');
  assert.ok(r.made, 'and Enter makes the task');
});

test('Settings opens every page', { skip, timeout: 60000 }, async () => {
  const pages = await app.ev(`(async () => {
    const out = {};
    for (const tab of ['general', 'hours', 'remind', 'ai', 'account', 'todoist', 'calendar', 'canvas', 'email', 'data']) {
      T.settings.openSettings(tab); await T.frame();
      const m = [...document.querySelectorAll('.modal')].at(-1);
      out[tab] = m.querySelector('.m-body').textContent.length;
      // each page's own segmented controls and switches, pressed once
      for (const b of [...m.querySelectorAll('.m-body .seg button')].slice(0, 8)) { b.click(); await T.frame(); }
      await T.closeAll();
    }
    taskbook.state.settings.theme = 'system'; taskbook.state.settings.aiMode = 'local'; taskbook.save();
    return out;
  })()`);
  for (const [tab, n] of Object.entries(pages)) assert.ok(n > 40, `${tab} has something on it (${n} characters)`);
});

test('the sidebar\'s project, label and filter dialogs open and save', { skip, timeout: 30000 }, async () => {
  const r = await app.ev(`(async () => {
    const s = taskbook.state, before = s.projects.length;
    T.sidebar.projectModal(null); await T.frame();
    const m = [...document.querySelectorAll('.modal')].at(-1);
    const name = m.querySelector('input.inp');
    name.value = 'Garden'; name.dispatchEvent(new Event('input', { bubbles: true }));
    [...m.querySelectorAll('.m-foot .btn')].at(-1).click(); await T.frame();
    T.sidebar.filterModal(null); await T.frame();
    const f = [...document.querySelectorAll('.modal')].at(-1);
    const inputs = f.querySelectorAll('input.inp, textarea');
    inputs[0].value = 'Due soon'; inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
    if (inputs[1]) { inputs[1].value = 'due before: +3 days & p1'; inputs[1].dispatchEvent(new Event('input', { bubbles: true })); }
    [...f.querySelectorAll('.m-foot .btn')].at(-1).click(); await T.frame();
    // a project's own menu in the sidebar
    const row = [...document.querySelectorAll('#sidebar .sb-item, #sidebar button')].find((n) => n.textContent.includes('Garden'));
    row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 50, clientY: 300 })); await T.frame();
    const items = T.menuItems(); T.shell.closeMenu();
    return { added: s.projects.length - before, filter: s.filters.some((x) => x.name === 'Due soon'), items, view: s.ui.view.type };
  })()`);
  assert.equal(r.added, 1, 'a project called Garden');
  assert.ok(r.filter, 'and a filter called Due soon');
});

test('every / command answers on the on-device engine, each with its card', { skip, timeout: 90000 }, async () => {
  const r = await app.ev(`(async () => {
    const s = taskbook.state, launch = s.projects.find((p) => p.name === 'Atlas Launch');
    const big = s.tasks.filter((t) => !t.completed && !t.parentId).sort((a, b) => (b.duration || 0) - (a.duration || 0))[0];
    const runs = [
      ['/brief', {}], ['/brief', { text: 'tomorrow' }], ['/brief', { text: 'friday' }],
      ['/breakdown', { taskId: big.id }], ['/breakdown', { text: big.content + ' into 5 steps' }],
      ['/review', { projectId: launch.id }], ['/review', { text: 'overdue' }], ['/review', { text: '@deep' }],
      ['/timeblock', { projectId: launch.id }], ['/timeblock', { text: 'next 3 days' }], ['/timeblock', { text: 'p1' }],
      ['/extract', { text: 'From the meeting: Priya to send the budget by Friday. We need to book the venue next week, and someone should email the speakers. #Work' }],
      ['/week', {}], ['/week', { text: 'last week' }],
    ];
    const out = [];
    for (const [cmd, ctx] of runs) {
      T.ai.openAI(cmd, ctx); await T.frame();
      for (let i = 0; i < 80 && document.querySelector('.ai-panel .thinking, .ai-panel .dots'); i++) await new Promise((r) => setTimeout(r, 50));
      await T.frame();
      const last = [...document.querySelectorAll('.ai-panel .msg')].at(-1);
      out.push([cmd, ctx.text || '', last?.textContent.length || 0, !!last?.querySelector('.change, .ch-card, .card')]);
    }
    return out;
  })()`);
  for (const [cmd, text, len] of r) assert.ok(len > 10, `${cmd} ${text} answered`);
  assert.ok(r.some(([cmd, , , card]) => cmd === '/timeblock' && card), '/timeblock comes back with a change card');
});

test('a command\'s change card shows everything, then undoes it', { skip, timeout: 30000 }, async () => {
  const r = await app.ev(`(async () => {
    const s = taskbook.state, blocks = () => JSON.stringify(s.tasks.map((t) => (t.timeBlock || []).length));
    const before = blocks();
    T.ai.openAI('/timeblock', { text: 'this week' }); await T.frame();
    for (let i = 0; i < 80 && document.querySelector('.ai-panel .thinking, .ai-panel .dots'); i++) await new Promise((r) => setTimeout(r, 50));
    await T.frame();
    const changed = blocks() !== before;
    const card = () => [...document.querySelectorAll('.ai-panel .msg .change')].at(-1);
    const btn = (t) => [...card().querySelectorAll('button')].find((b) => b.textContent.trim() === t);
    const preview = card().querySelectorAll('.change-h, .ex, li, .row').length;
    btn('Show all')?.click(); await T.frame();
    const editing = card().querySelectorAll('.change-edit .prop').length;
    card().querySelector('.change-edit .prop .iconbtn')?.click(); await T.frame();     // send one back to the backlog
    const oneBack = blocks();
    (btn('Undo all') || btn('Undo'))?.click(); await T.frame();
    return { changed, preview, editing, oneBack: oneBack !== before, restored: blocks() === before };
  })()`);
  assert.ok(r.changed, 'time-blocking this week placed something');
  assert.ok(r.editing > 0, `Show all lists each task to edit (${r.editing})`);
  assert.ok(r.oneBack, 'and one of them can be sent back to the backlog');
  assert.ok(r.restored, 'Undo put every block back');
});

test('the plan review\'s findings each come with a fix that does something', { skip, timeout: 60000 }, async () => {
  const r = await app.ev(`(async () => {
    const s = taskbook.state, launch = s.projects.find((p) => p.name === 'Atlas Launch');
    T.ai.openAI('/review', { projectId: launch.id }); await T.frame();
    for (let i = 0; i < 80 && document.querySelector('.ai-panel .thinking, .ai-panel .dots'); i++) await new Promise((r) => setTimeout(r, 50));
    await T.frame();
    const msg = [...document.querySelectorAll('.ai-panel .msg.bot')].at(-1);
    const findings = msg.querySelectorAll('.card2').length;
    msg.querySelector('.card2 .c2f .btn.ghost')?.click(); await T.frame();                // dismiss one
    const id = msg.dataset.msg;
    const fixes = () => [...(document.querySelector('[data-msg="' + id + '"]')?.querySelectorAll('.card2 .c2f .btn:not(.ghost)') || [])];
    const labels = fixes().map((b) => b.textContent.trim());
    let pressed = 0;
    // the thread redraws after each fix (a fixed card says so), so the buttons are found again every time
    for (let i = 0; i < 25; i++) {
      const b = fixes().find((x) => !x.disabled);
      if (!b) break;
      b.click(); pressed++; await T.frame(); await T.frame();
      for (let j = 0; j < 40 && document.querySelector('.ai-panel .thinking, .ai-panel .dots'); j++) await new Promise((r) => setTimeout(r, 50));
      // a fix that needs a decision per task opens a dialog: take its first choice and apply
      const m = [...document.querySelectorAll('.modal')].at(-1);
      if (m) { [...m.querySelectorAll('.m-foot .btn')].at(-1)?.click(); await T.frame(); await T.closeAll(); }
    }
    return { findings, labels, pressed };
  })()`);
  assert.ok(r.findings >= 3, `the demo launch has things wrong with it (${r.findings} findings)`);
  assert.ok(r.pressed >= 3, `and the fixes could be pressed (${r.labels.join(' · ')})`);
});

test('the per-task fix dialogs each list their tasks', { skip, timeout: 30000 }, async () => {
  const r = await app.ev(`(async () => {
    const s = taskbook.state, open = s.tasks.filter((t) => !t.completed).slice(0, 4);
    const out = {};
    T.fix.rewriteModal(open.map((t) => ({ taskId: t.id, original: t.content, suggestion: 'Write ' + t.content.toLowerCase(), why: 'Starts with a verb' })));
    await T.frame(); out.rewrite = [...document.querySelectorAll('.modal')].at(-1)?.textContent.length || 0;
    [...[...document.querySelectorAll('.modal')].at(-1).querySelectorAll('.m-foot .btn')].at(-1)?.click(); await T.frame(); await T.closeAll();
    T.fix.triageModal({ taskIds: open.map((t) => t.id), overBy: 120 }); await T.frame();
    const tm = [...document.querySelectorAll('.modal')].at(-1); out.triage = tm?.textContent.length || 0;
    for (const b of [...(tm?.querySelectorAll('.m-body button, .m-body .seg button') || [])].slice(0, 6)) { b.click(); await T.frame(); }
    [...(tm?.querySelectorAll('.m-foot .btn') || [])].at(-1)?.click(); await T.frame(); await T.closeAll();
    T.fix.staleModal(open.map((t) => t.id)); await T.frame();
    const sm = [...document.querySelectorAll('.modal')].at(-1); out.stale = sm?.textContent.length || 0;
    for (const b of [...(sm?.querySelectorAll('.m-body button') || [])].slice(0, 6)) { b.click(); await T.frame(); }
    [...(sm?.querySelectorAll('.m-foot .btn') || [])].at(-1)?.click(); await T.frame(); await T.closeAll();
    return out;
  })()`);
  assert.ok(r.rewrite > 40 && r.triage > 40 && r.stale > 40, JSON.stringify(r));
});

test('Incoming lists what Canvas and email found; Accept makes a linked task, Skip and Restore move it about', { skip, timeout: 30000 }, async () => {
  const r = await app.ev(`(async () => {
    const s = taskbook.state, I = T.incoming, U = await import('/src/util.js');
    // connected, so the page shows its bar and its sections rather than the invitation to connect
    localStorage.setItem('taskbook.canvas', JSON.stringify({ feed: 'https://school.instructure.com/feeds/calendars/user_x.ics' }));
    const due = U.addDays(U.today(), 3);
    I.addIncoming([
      { key: 'canvas:1', source: 'canvas', title: 'Lab report 4', due, course: 'BIO 101', link: 'https://school.instructure.com/courses/1/assignments/1', description: 'Write up the enzyme lab.' },
      { key: 'canvas:2', source: 'canvas', title: 'Reading response', due: U.addDays(U.today(), 1), course: 'ENG 200', duration: 45 },
      { key: 'gmail:m1:reply', source: 'gmail', title: 'Reply to the club treasurer', from: 'Treasurer', subject: 'Dues', why: 'asks for an answer', link: 'https://mail.google.com/mail/u/0/#all/m1' },
      { key: 'gmail:m2:form', source: 'gmail', title: 'Return the permission form', from: 'School office', subject: 'Trip' },
    ]);
    await T.go({ type: 'incoming' });
    const titles = () => [...document.querySelectorAll('#view .inc-row:not(.skipped) .t-title')].map((n) => n.textContent);
    const shown = titles();
    const row = (t) => [...document.querySelectorAll('#view .inc-row')].find((n) => n.querySelector('.t-title').textContent === t);
    const press = async (t, label) => { [...row(t).querySelectorAll('button')].find((b) => b.textContent.trim() === label).click(); await T.frame(); };
    await press('Lab report 4', 'Accept');
    const made = T.find('Lab report 4');
    await press('Reply to the club treasurer', 'Skip');
    const afterSkip = titles();
    [...document.querySelectorAll('#view .sec-head')].find((n) => n.textContent.includes('Skipped'))?.click(); await T.frame();
    const skippedShown = !!row('Reply to the club treasurer');
    await press('Reply to the club treasurer', 'Restore');
    const restored = titles().includes('Reply to the club treasurer');
    [...document.querySelectorAll('#view .inc-bar button')].find((b) => b.textContent.startsWith('Accept all'))?.click(); await T.frame();
    localStorage.removeItem('taskbook.canvas');
    return { shown, made: made && [made.labels, !!made.canvas, made.canvas.link], afterSkip, skippedShown, restored, left: s.incoming.items.length,
      linked: s.tasks.filter((t) => t.canvas || t.gmail).map((t) => t.content).sort() };
  })()`);
  assert.deepEqual(r.shown.sort(), ['Lab report 4', 'Reading response', 'Reply to the club treasurer', 'Return the permission form']);
  assert.deepEqual(r.made, [['canvas'], true, 'https://school.instructure.com/courses/1/assignments/1'], 'labelled @canvas and linked back');
  assert.ok(!r.afterSkip.includes('Reply to the club treasurer'));
  assert.ok(r.skippedShown, 'a skip is listed under Skipped');
  assert.ok(r.restored, 'and Restore puts it back');
  assert.equal(r.left, 0, 'Accept all took the rest');
  assert.deepEqual(r.linked, ['Lab report 4', 'Reading response', 'Reply to the club treasurer', 'Return the permission form']);
});

test('dragging a task to another place in its list moves it there', { skip, timeout: 30000 }, async () => {
  const r = await app.ev(`(async () => {
    const s = taskbook.state, p = s.projects.find((x) => x.name === 'Q3 Report');
    s.ui.layout[p.id] = 'list'; Object.assign(s.ui, { sortBy: 'default', groupBy: 'default', aiPanel: null, selectedTask: null });
    await T.go({ type: 'project', id: p.id }); await new Promise((r) => setTimeout(r, 400));
    const items = [...document.querySelectorAll('#view [data-drag-item]')];
    if (items.length < 3) return { skipped: true };
    const a = items[0], target = items[2].getBoundingClientRect(), start = a.getBoundingClientRect();
    const id = a.dataset.dragItem || a.dataset.flip;
    const at = (type, x, y, n = a) => n.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1, button: 0, buttons: type === 'pointerup' ? 0 : 1, isPrimary: true, pointerType: 'mouse' }));
    const x = start.left + 40, y = start.top + start.height / 2;
    at('pointerdown', x, y);
    for (let i = 1; i <= 12; i++) { at('pointermove', x, y + ((target.bottom + 4 - y) * i) / 12, document); await new Promise((r) => setTimeout(r, 16)); }
    const lifted = !!document.querySelector('.lifted');
    at('pointerup', x, target.bottom + 4, document);
    await new Promise((r) => setTimeout(r, 1200)); await T.frame();
    const after = [...document.querySelectorAll('#view [data-drag-item]')].map((n) => n.dataset.dragItem || n.dataset.flip);
    return { lifted, from: 0, to: after.indexOf(id) };
  })()`);
  if (r.skipped) return;
  assert.ok(r.lifted, 'the task lifts out once the pointer has travelled');
  assert.notEqual(r.to, 0, 'and lands further down');
});

test('the Planner, Insights and Completed pages take their own controls', { skip, timeout: 30000 }, async () => {
  const r = await app.ev(`(async () => {
    const out = {};
    for (const type of ['planner', 'stats', 'completed']) {
      await T.go({ type });
      const buttons = [...document.querySelectorAll('#view button, #view .seg button')].filter((b) => !/delete|remove|clear/i.test(b.textContent + b.title)).slice(0, 12);
      for (const b of buttons) { if (b.isConnected) { b.click(); await T.frame(); T.shell.closeMenu(); await T.closeAll(); } }
      out[type] = document.querySelector('#view').textContent.length;
    }
    return out;
  })()`);
  for (const [k, n] of Object.entries(r)) assert.ok(n > 20, `${k} drew (${n})`);
});

test('the calendar draws the week\'s blocks, and a block can be opened', { skip, timeout: 30000 }, async () => {
  const r = await app.ev(`(async () => {
    const s = taskbook.state;
    s.ui.layout.upcoming = 'calendar'; s.ui.calRange = 'week'; await T.go({ type: 'upcoming' });
    const blocks = document.querySelectorAll('#view .blk').length;
    const nav = [...document.querySelectorAll('#view .cal-nav button, #view .cal-head button, #topbar .seg button')];
    for (const b of nav.slice(0, 8)) { b.click(); await T.frame(); }
    const blk = document.querySelector('#view .blk:not(.busy)');
    blk?.click(); await T.frame();
    blk?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 300 })); await T.frame();
    T.shell.closeMenu();
    const cell = document.querySelector('#view .cal-col, #view .cal-cell, #view .cal-day');
    cell?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 400, clientY: 400 })); await T.frame();
    await T.closeAll();
    s.ui.layout.upcoming = 'list'; s.ui.calRange = 'week'; taskbook.emit();
    return { blocks };
  })()`);
  assert.ok(r.blocks > 0, 'the demo\'s time blocks are on the calendar');
});

test('the /metrics dashboard adds up the rows the server returns', { skip, timeout: 30000 }, async () => {
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const rows = [];
  for (let a = 0; a < 7; a++) {
    rows.push({ pid: 'acct' + a, day: day(20 - a), counts: { open: 1, ob_start: 1, ob_step_2: 1, ob_done: a % 2, ask: a, ask_applied: a, cmd_brief: 1, add_ai: 2, tour_start: 1, tour_ask: a % 2, fb_up_ask: 1, nps_9: a % 3 === 0 ? 1 : 0 }, snapshot: { device: a % 2 ? 'phone' : 'computer', engine: 'shared', tasks: 10 * a, use: 'school', ai_made_30: 4, ai_done_30: 2 } });
    rows.push({ pid: 'acct' + a, day: day(3), counts: { open: 1, view_today: 3, ai_shared: 4 }, snapshot: { device: 'computer' } });
    rows.push({ pid: 'v.visit' + a, day: day(21 - a), counts: { lp_view: 1, lp_engaged: 1, lp_cta_hero: 1, gate_view: 1, signup: a % 2 }, snapshot: { source: 'search', country: 'US', device: 'computer', browser: 'chrome' } });
  }
  app.serverSays('/api/metrics/rows', { rows, more: false });
  await app.go('/metrics');
  await app.until("!!document.querySelector('.dash-sec')");
  const r = await app.ev(`(async () => {
    const sections = [...document.querySelectorAll('.dash-h')].map((n) => n.textContent);
    for (const b of [...document.querySelectorAll('#dash .seg button, #dash button')].slice(0, 6)) { b.click(); await new Promise((r) => setTimeout(r, 60)); }
    return { sections, tiles: document.querySelectorAll('.dash-tile').length };
  })()`);
  assert.ok(r.sections.length >= 4, r.sections.join(', '));
  assert.ok(r.tiles >= 6);
  app.serverSays('/api/metrics/rows', { error: 'no' }, 403);
  await app.go('/metrics');
  await app.until("document.querySelector('.dash-title')?.textContent === 'Not this account'");
  app.serverSays('/api/metrics/rows', { error: 'off' }, 501);
  await app.go('/metrics');
  await app.until("document.querySelector('.dash-title')?.textContent === 'Metrics aren’t switched on'");
});

test('nothing on any of these screens threw an error', { skip }, () => {
  assert.deepEqual(app.errors, []);
});
