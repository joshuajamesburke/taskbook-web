/* ---------------------------------------------------------------
   Trying Taskbook before signing up, in a real browser · integration, black-box

   Get started on the landing page makes a trial (an anonymous Supabase
   account) instead of showing the sign-in screen. The visitor goes
   through the guided start and sees their week planned, is asked to
   save it under that plan, asks for an email link, and opens it: the
   same account now has their address, the work is still there, and its
   first copy goes up to the account. Supabase is faked at the network
   edge (its auth and the taskbooks table), as the model is; nothing
   here reaches the real one.
   --------------------------------------------------------------- */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openApp, hasChrome, SUPABASE } from './browser.mjs';

const skip = hasChrome() ? false : 'Chrome is not installed here';
const ID = '7d3c1e2a-4b5f-4a6e-9c8d-0e1f2a3b4c5d';
const at = new Date().toISOString();
const user = (more) => ({ id: ID, aud: 'authenticated', role: 'authenticated', created_at: at, user_metadata: {}, ...more });
const trialUser = user({ is_anonymous: true, app_metadata: { provider: 'anonymous', providers: ['anonymous'] } });
const savedUser = user({ is_anonymous: false, email: 'new-student@example.com', app_metadata: { provider: 'email', providers: ['anonymous', 'email'] } });
const session = (token, u) => ({ access_token: token, refresh_token: token + '-r', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: u });

let app;
const seen = [];        // what was sent to Supabase, in order
before(async () => {
  if (skip) return;
  app = await openApp({ supabase: true });
  app.fakeHost(SUPABASE, ({ method, path, body, headers }) => {
    seen.push({ method, path, body });
    if (method === 'POST' && path === '/auth/v1/signup') return { body: session('trial-token', trialUser) };
    if (method === 'PUT' && path === '/auth/v1/user') return { body: { ...trialUser, new_email: JSON.parse(body).email } };
    if (method === 'GET' && path === '/auth/v1/user') {
      return /linked-token/.test(headers.Authorization || headers.authorization || '') ? { body: savedUser } : { body: trialUser };
    }
    if (method === 'GET' && path === '/rest/v1/taskbooks') return { body: [] };
    if (method === 'POST' && path === '/rest/v1/taskbooks') return { body: { updated_at: new Date().toISOString() } };
    return { body: {} };
  });
});
after(async () => { await app?.close(); });

const title = () => app.ev("document.querySelector('.ob-title, .gate-title, .lp-h1')?.textContent");
const inDays = (n) => { const d = new Date(Date.now() + n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

test('Get started opens the app on a trial, with no sign-in screen', { skip, timeout: 60000 }, async () => {
  await app.go('/');
  await app.click('.lp-hero a', 'Get started');
  await app.until("document.querySelector('.ob-title')?.textContent === 'What will you use Taskbook for?'", 20000);
  assert.equal(await app.ev("!!document.querySelector('.gate')"), false, 'the sign-in screen never showed');
  assert.ok(seen.some((r) => r.method === 'POST' && r.path === '/auth/v1/signup'), 'an account with no details was made');
  assert.equal(await app.ev("localStorage.getItem('taskbook.trial')"), ID);
  assert.equal(await app.ev("location.search"), '', 'the ?try flag came off the address');
  assert.ok(await app.ev("!!document.querySelector('.sb-save')"), 'the sidebar says the work is only in this browser');
  assert.equal(seen.some((r) => r.path.startsWith('/rest/v1/taskbooks')), false, 'a trial keeps no cloud copy');
});

test('the week it plans is offered for saving right under the plan, and an email link is asked for', { skip, timeout: 60000 }, async () => {
  await app.ev("Object.assign(taskbook.state.settings, { aiMode: 'claude', aiModeChosen: true, apiKey: 'test-key-not-real' }); taskbook.save(); true");
  await app.click('.ob-tile', 'School');
  await app.click('.ob-foot .btn', 'Continue');
  await app.click('.ob-foot .btn', 'Continue');
  await app.click('.ob-foot .btn', 'Skip for now');
  await app.type('.ob textarea', 'Lab report due Friday\nRead chapter 4 for Monday');
  app.modelSays({ reply: 'Here is your week.', actions: [
    { type: 'add', content: 'Write the lab report', due: inDays(1), duration: 90 },
    { type: 'add', content: 'Read chapter 4', due: inDays(4), duration: 60 },
  ] });
  await app.click('.ob-foot .btn', 'Plan it with Assist');
  await app.until("document.querySelector('.ob-title')?.textContent === 'Here’s what Assist made of it'");
  await app.click('.ob-foot .btn', 'Add 2 and plan my week');
  await app.until("document.querySelector('.ob-title')?.textContent === 'Your week, planned'");
  assert.equal(await app.ev("document.querySelector('.ob-save-h')?.textContent"), 'Keep this week');

  await app.type('.ob-save input[type=email]', 'new-student@example.com');
  await app.click('.ob-save .btn', 'Email me a link');
  await app.until("/Link sent to new-student@example.com/.test(document.querySelector('.ob-save [role=status]')?.textContent || '')");
  const asked = seen.find((r) => r.method === 'PUT' && r.path === '/auth/v1/user');
  assert.equal(JSON.parse(asked.body).email, 'new-student@example.com', 'the address is added to the same account, not a new one');

  await app.click('.ob-foot .btn', 'Open Taskbook');
  await app.until("!document.querySelector('.ob') && !!document.querySelector('.sb-save')");
  assert.equal(await title(), undefined, 'in the app, on the trial, until the link is opened');
});

test('opening the link saves the same account: the work stays, and its first copy goes up', { skip, timeout: 60000 }, async () => {
  await app.go('/privacy');      // the link opens a new page; going from /app to /app#… would only move to the fragment
  await app.go(`/app#access_token=linked-token&refresh_token=linked-token-r&expires_in=3600&expires_at=${Math.floor(Date.now() / 1000) + 3600}&token_type=bearer&type=email_change`);
  await app.until("!document.querySelector('.sb-save') && [...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('Saved. Your work is in your account now.'))", 20000);
  const tasks = await app.ev('taskbook.state.tasks.map((t) => t.content)');
  assert.deepEqual(tasks, ['Write the lab report', 'Read chapter 4'], 'nothing was lost or replaced');
  await app.until("JSON.parse(localStorage.getItem('taskbook.sync') || '{}').userId === " + JSON.stringify(ID));
  const up = seen.filter((r) => r.method === 'POST' && r.path === '/rest/v1/taskbooks');
  assert.equal(up.length >= 1, true, 'the account got its first copy');
  assert.equal(JSON.parse(up.at(-1).body).user_id, ID, 'under the trial’s own id: nothing changed hands');
  assert.equal(await app.ev("localStorage.getItem('taskbook.trial')"), null, 'the trial is over');
});

test('no errors were thrown in the page', { skip }, () => assert.deepEqual(app.errors.filter((e) => !/Failed to fetch/.test(e)), []));
