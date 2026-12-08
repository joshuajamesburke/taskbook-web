/* ---------------------------------------------------------------
   The Todoist mirror, both ways, in a real browser · integration, white-box

   The app's own todoist.js, run in headless Chrome against a stand-in
   for Todoist's Sync API (POST api.todoist.com/api/v1/sync, the only
   endpoint it uses): it applies each command it is sent, maps temporary
   ids to real ones, and hands back changes "made in Todoist" on the next
   incremental read. Checked against what CLAUDE.md says the mirror does:
   priority inverted, floating times, recurrence as a due string, a
   duration only on a timed task, only the difference sent, our own
   changes recognised as echoes, and a refused token stopping it.
   --------------------------------------------------------------- */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openApp, hasChrome } from './browser.mjs';

const skip = hasChrome() ? false : 'Chrome is not installed here';
let app, todo;

/** A Todoist account that keeps what it is sent, as far as the mirror can tell. */
function fakeTodoist() {
  const db = { projects: [{ id: 'P0', name: 'Inbox', inbox_project: true }], sections: [], items: [] };
  const commands = [], changes = [], auth = [];
  let n = 0, tokens = 0;
  const self = {
    db, commands, auth, refuse: false,
    /** Something done in Todoist's own app, reported on the next incremental read. */
    remote: (item) => { const had = db.items.find((x) => x.id === item.id); if (had) Object.assign(had, item); else db.items.push(item); changes.push({ ...had, ...item }); },
    item: (content) => db.items.find((x) => x.content === content),
    handle({ body, headers }) {
      auth.push(headers.Authorization || headers.authorization);
      if (self.refuse) return { status: 401, body: { error: 'Unauthorized' } };
      const p = new URLSearchParams(body);
      if (p.has('commands')) {
        const status = {}, temp = {};
        const real = (v) => temp[v] || v;
        for (const c of JSON.parse(p.get('commands'))) {
          commands.push(c);
          const a = Object.fromEntries(Object.entries(c.args).map(([k, v]) => [k, /_id$|^id$/.test(k) ? real(v) : v]));
          const id = 'T' + (++n);
          const find = () => db.items.find((x) => x.id === a.id);
          if (c.type === 'project_add') { db.projects.push({ id, ...a }); temp[c.temp_id] = id; }
          else if (c.type === 'section_add') { db.sections.push({ id, ...a }); temp[c.temp_id] = id; }
          else if (c.type === 'item_add') { db.items.push({ id, ...a, checked: false, added_at: new Date().toISOString() }); temp[c.temp_id] = id; }
          else if (c.type === 'item_update') Object.assign(find(), a);
          else if (c.type === 'item_close') find().checked = true;
          else if (c.type === 'item_uncomplete') find().checked = false;
          else if (c.type === 'item_delete') db.items = db.items.filter((x) => x.id !== a.id);
          status[c.uuid] = 'ok';
        }
        return { body: { sync_status: status, temp_id_mapping: temp, sync_token: 's' + (++tokens) } };
      }
      const types = JSON.parse(p.get('resource_types') || '[]');
      if (types.includes('user')) return { body: { user: { id: 'U1', full_name: 'Sam Example', email: 'sam@example.com', inbox_project_id: 'P0' }, sync_token: 's0' } };
      if (!types.includes('items')) return { body: { projects: db.projects, sections: db.sections, sync_token: 's' + (++tokens) } };
      return { body: { items: changes.splice(0), projects: [], sections: [], sync_token: 's' + (++tokens) } };
    },
  };
  return self;
}

/* The page's modules, and one pass of the mirror once the account copy counts as landed (Supabase is blocked here). */
const PAGE = `(async () => {
  window.TD = { td: await import('/src/todoist.js'), store: await import('/src/store.js'), sync: await import('/src/sync.js'), util: await import('/src/util.js') };
  TD.pass = async () => { Object.assign(TD.sync.sync, { ready: true, status: 'idle' }); await TD.td.flushTodoist(); return TD.td.todoist.status; };
  TD.task = (c) => taskbook.state.tasks.find((t) => t.content === c);
  return true;
})()`;

before(async () => {
  if (skip) return;
  app = await openApp();
  todo = fakeTodoist();
  app.fakeHost('api.todoist.com', todo.handle);
  await app.go('/privacy');
  await app.signIn('mirror@example.com');
  await app.ev(`localStorage.setItem('taskbook.v1', JSON.stringify({ settings: { onboarded: true, aiMode: 'local', aiModeChosen: true, tour: { done: [], hidden: true }, metrics: false } })); true`);
  await app.go('/app');
  await app.until('!!window.taskbook && !document.body.classList.contains("gated")');
  await app.ev('taskbook.clear(); true');                  // a new account's Inbox
  await app.ev(PAGE);
});
after(async () => { await app?.close(); });

test('connecting checks the token with Todoist, and the token stays out of the synced copy', { skip, timeout: 30000 }, async () => {
  const user = await app.ev("(async () => { await TD.td.connectTodoist('td-token-123'); return TD.td.todoist.user; })()");
  assert.deepEqual(user, { id: 'U1', name: 'Sam Example', email: 'sam@example.com' });
  assert.equal(todo.auth.at(-1), 'Bearer td-token-123');
  assert.equal(await app.ev("JSON.parse(localStorage.getItem('taskbook.todoist')).token"), 'td-token-123', 'kept on this device');
  assert.equal(await app.ev("JSON.stringify(taskbook.state).includes('td-token-123')"), false, 'and never in state');
});

// #region white-box
test('a mirrored project goes over whole, in Todoist\'s terms: parents before children, sections, inverted priority', { skip, timeout: 30000 }, async () => {
  const status = await app.ev(`(async () => {
    const { store, util } = TD, d = util.addDays(util.today(), 3);
    const p = store.addProject({ name: 'Garden', color: 'green' });
    const spring = store.addSection(p.id, 'Spring');
    const seeds = store.addTask({ projectId: p.id, sectionId: spring.id, content: 'Order seeds', priority: 1, due: { date: d, time: '14:30' }, duration: 30, labels: ['shopping'] });
    store.addTask({ projectId: p.id, parentId: seeds.id, content: 'Sow tomatoes' });
    store.addTask({ projectId: p.id, content: 'Water the beds', due: { date: d, time: '09:00', recurring: 'every friday' } });
    store.addTask({ projectId: p.id, content: 'Build a cold frame', duration: 120, due: { date: d } });
    store.addTask({ content: 'Not mirrored: the Inbox is not ticked' });
    TD.td.setTodoistProject(p.id, true);
    window.TD.day = d;
    return TD.pass();
  })()`);
  assert.equal(status, 'idle');
  const day = await app.ev('TD.day');
  const types = todo.commands.map((c) => c.type);
  assert.deepEqual(types, ['project_add', 'section_add', 'item_add', 'item_add', 'item_add', 'item_add']);
  const [proj, sec, ...items] = todo.commands;
  assert.deepEqual(proj.args, { name: 'Garden', color: 'green' });
  assert.equal(sec.args.project_id, proj.temp_id, 'the section points at the project made in the same request');
  const by = Object.fromEntries(items.map((c) => [c.args.content, c]));
  assert.equal(by['Order seeds'].args.priority, 4, 'Taskbook p1 is Todoist\'s 4');
  assert.deepEqual(by['Order seeds'].args.due, { date: `${day}T14:30:00` }, 'a floating time');
  assert.deepEqual(by['Order seeds'].args.duration, { amount: 30, unit: 'minute' });
  assert.equal(by['Order seeds'].args.section_id, sec.temp_id);
  assert.equal(by['Sow tomatoes'].args.parent_id, by['Order seeds'].temp_id, 'the sub-task follows its parent');
  assert.deepEqual(by['Water the beds'].args.due, { string: 'every friday at 09:00', lang: 'en' }, 'recurrence goes as words');
  assert.equal(by['Build a cold frame'].args.duration, undefined, 'no duration on an untimed task: Todoist wouldn\'t show it');
  assert.equal(todo.db.items.length, 4);
  const names = ['Order seeds', 'Sow tomatoes', 'Water the beds', 'Build a cold frame'];
  const linked = await app.ev(`${JSON.stringify(names)}.map((c) => TD.task(c).todoist?.id)`);
  assert.deepEqual(linked, names.map((c) => todo.item(c).id), 'each task now knows its Todoist id');
});
// #endregion

test('the next pass sends only what changed, and a finished task is closed there', { skip, timeout: 30000 }, async () => {
  const sent = todo.commands.length;
  await app.ev(`(async () => {
    TD.store.updateTask(TD.task('Build a cold frame').id, { content: 'Build the cold frame' });
    TD.store.toggleTask(TD.task('Sow tomatoes').id);
    await TD.pass();
    await TD.pass();
    return true;
  })()`);
  const now = todo.commands.slice(sent);
  assert.deepEqual(now.map((c) => c.type).sort(), ['item_close', 'item_update']);
  const upd = now.find((c) => c.type === 'item_update');
  assert.equal(upd.args.content, 'Build the cold frame');
  assert.equal(upd.args.due, undefined, 'an unchanged date isn\'t resent, so Todoist doesn\'t re-read a recurrence');
  assert.equal(todo.item('Sow tomatoes').checked, true);
});

test('changes made in Todoist come back: an edit, a new task, a completion and a deletion', { skip, timeout: 30000 }, async () => {
  const garden = todo.db.projects.find((p) => p.name === 'Garden').id;
  const sent = todo.commands.length;
  todo.remote({ id: todo.item('Water the beds').id, content: 'Water the raised beds' });
  todo.remote({ id: 'R1', content: 'Buy mulch', project_id: garden, priority: 3, due: { date: '2027-01-04' }, added_at: new Date().toISOString(), checked: false });
  todo.remote({ id: 'R0', content: 'From before the mirror', project_id: garden, added_at: '2020-01-01T00:00:00Z', checked: false });
  todo.remote({ id: todo.item('Order seeds').id, checked: true, completed_at: new Date().toISOString() });
  todo.remote({ id: todo.item('Build the cold frame').id, is_deleted: true });
  const r = await app.ev(`(async () => {
    await TD.pass();
    const mulch = TD.task('Buy mulch');
    return {
      water: !!TD.task('Water the raised beds'), mulch: mulch && [mulch.priority, mulch.due.date, taskbook.state.projects.find((p) => p.id === mulch.projectId).name],
      old: !!TD.task('From before the mirror'), seeds: TD.task('Order seeds').completed, frame: !!TD.task('Build the cold frame'),
    };
  })()`);
  assert.equal(r.water, true, 'renamed here as it was there');
  assert.deepEqual(r.mulch, [2, '2027-01-04', 'Garden'], 'Todoist\'s 3 is Taskbook\'s p2');
  assert.equal(r.old, false, 'tasks older than the connection are left in Todoist');
  assert.equal(r.seeds, true);
  assert.equal(r.frame, false);
  assert.deepEqual(todo.commands.slice(sent), [], 'none of it echoes back to Todoist');
});

// #region regression
test('regression: a task that came from Todoist, deleted here before anything else changed, is deleted there too', { skip, timeout: 30000 }, async () => {
  // Only a pass with something to send updated the list of what Todoist holds, so a pulled task wasn't on it yet and
  // deleting it here never reached Todoist
  const sent = todo.commands.length;
  await app.ev("(async () => { TD.store.deleteTask(TD.task('Buy mulch').id); await TD.pass(); return true; })()");
  const now = todo.commands.slice(sent);
  assert.deepEqual(now.map((c) => [c.type, c.args.id]), [['item_delete', 'R1']]);
  assert.equal(todo.item('Buy mulch'), undefined);
});
// #endregion

test('a refused token stops the mirror and says why; disconnecting forgets it', { skip, timeout: 30000 }, async () => {
  todo.refuse = true;
  const r = await app.ev("(async () => { await TD.pass(); return [TD.td.todoist.status, TD.td.todoist.error]; })()");
  assert.deepEqual(r, ['error', 'the API token was rejected']);
  todo.refuse = false;
  const off = await app.ev("(async () => { TD.td.disconnectTodoist(); return [TD.td.todoist.status, localStorage.getItem('taskbook.todoist')]; })()");
  assert.deepEqual(off, ['off', null]);
  const wrong = await app.ev("(async () => { try { await TD.td.connectTodoist('x'); return 'connected'; } catch (e) { return e.message; } })()").catch((e) => e.message);
  assert.equal(wrong, 'connected', 'a token Todoist accepts connects again, and the links on the tasks carry on');
});

test('nothing in the mirror threw an error', { skip }, () => {
  assert.deepEqual(app.errors, []);
});
