/* ---------------------------------------------------------------
   A new user's first five minutes, in a real browser · integration, black-box

   The whole workflow end to end: the landing page, the sign-in screen,
   the five steps of the guided start, Assist asking a question and
   planning the week, and the calendar it ends on. Written from what a
   user sees (headings, buttons, where things land), not from the code.
   Only the edges are faked: the AI model, Supabase and the server's
   /api/* routes. Two of these tests are regressions for bugs a user
   would have hit; the last is adversarial, checking that nothing typed
   ever leaves in the usage counts.
   --------------------------------------------------------------- */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openApp, hasChrome } from './browser.mjs';

const skip = hasChrome() ? false : 'Chrome is not installed here';
let app;
before(async () => { if (!skip) app = await openApp(); });
after(async () => { await app?.close(); });

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const inDays = (n) => ymd(new Date(Date.now() + n * 864e5));
const title = () => app.ev("document.querySelector('.ob-title, .gate-title, .lp-h1')?.textContent");

// #region integration
test('from the landing page to a week Assist has planned', { skip, timeout: 90000 }, async () => {
  await app.go('/');
  assert.equal(await title(), 'Hand it anything. Get back tasks you can start.');
  await app.click('.lp-hero a', 'Get started');
  await app.until("document.querySelector('.gate-title')?.textContent === 'Sign in to Taskbook'");

  await app.signIn();
  await app.go('/app');
  await app.until("document.querySelector('.ob-title')?.textContent === 'What will you use Taskbook for?'");
  // a key of its own, so the model is the test's, not Taskbook's shared one
  await app.ev("Object.assign(taskbook.state.settings, { aiMode: 'claude', aiModeChosen: true, apiKey: 'test-key-not-real' }); taskbook.save(); true");

  await app.click('.ob-tile', 'School');
  await app.click('.ob-foot .btn', 'Continue');
  assert.equal(await title(), 'When do you get things done?');
  await app.click('.ob-foot .btn', 'Continue');
  assert.equal(await title(), 'Bring in what you already have');
  await app.click('.ob-foot .btn', 'Skip for now');
  assert.equal(await title(), 'What’s on your plate?');

  await app.type('.ob textarea', 'History essay draft due Friday\nStudy for the bio test, about 3 hours');
  app.modelSays(
    { reply: 'One question first.', questions: [{ header: 'Essay', question: 'How long will the essay draft take?', options: [{ label: 'About 2 hours' }, { label: 'About 4 hours' }] }], actions: [] },
    { reply: 'Here is your week.', actions: [
      { type: 'project', name: 'Biology' },
      { type: 'add', content: 'Write the history essay draft', due: inDays(4), duration: 120, priority: 2 },
      { type: 'add', content: 'Study for the bio test', project: 'Biology', due: inDays(5), duration: 180 },
    ] },
  );
  await app.click('.ob-foot .btn', 'Plan it with Assist');
  await app.until("document.querySelector('.ob-title')?.textContent === 'One question first'");
  await app.click('.ask-opt', 'About 2 hours');
  await app.click('.ob-foot .btn', 'Continue');
  await app.until("document.querySelector('.ob-title')?.textContent === 'Here’s what Assist made of it'");
  await app.click('.ob-foot .btn', 'Add 2 and plan my week');
  await app.until("document.querySelector('.ob-title')?.textContent === 'Your week, planned'");
  await app.click('.ob-foot .btn', 'Open Taskbook');

  await app.until("!!document.querySelector('.cal-grid .blk:not(.busy)') && !!document.querySelector('.ai-panel')");
  const made = await app.ev("taskbook.state.tasks.map((t) => [t.content, (t.timeBlock || []).reduce((s, b) => s + (Date.parse(b.end) - Date.parse(b.start)) / 6e4, 0)])");
  assert.deepEqual(made, [['Write the history essay draft', 120], ['Study for the bio test', 180]], 'both tasks made, and every minute of them planned');
});
// #endregion

// #region regression
test('regression: every block sits under the day it is planned for', { skip, timeout: 30000 }, async () => {
  // Opening Assist as the calendar first drew left the blocks where the columns had been (Thursday's under Saturday)
  await app.sleep(1200);                                   // after the page has finished making room for Assist
  const misplaced = await app.ev(`(() => {
    const heads = [...document.querySelectorAll('.cal-grid .cal-hcell')].slice(1);
    return [...document.querySelectorAll('.cal-grid .blk:not(.busy):not(.ghost)')].filter((b) => {
      const day = Number(b.dataset.blk.split('|').at(1).slice(8, 10));
      const col = heads.find((h) => Number(h.querySelector('.dd')?.textContent) === day)?.getBoundingClientRect();
      const r = b.getBoundingClientRect(), mid = r.left + r.width / 2;
      return !col || mid < col.left || mid > col.right;
    }).length;
  })()`);
  assert.equal(misplaced, 0);
});
// #endregion

test('the Assist tour picks up where the guided start left off', { skip, timeout: 30000 }, async () => {
  // Assist is open beside the plan with the tour's first step written in: a change to their own task, waiting for Enter
  const steps = await app.ev("[...document.querySelectorAll('.sbt-step')].map((b) => [b.querySelector('.sbt-l').textContent, b.classList.contains('done')])");
  assert.equal(steps.length, 6);
  assert.deepEqual(steps.filter(([, done]) => done).map(([name]) => name), ['Plan your week'], 'setup already planned the week');
  const typed = await app.ev("document.querySelector('.ai-compose textarea').value");
  assert.match(typed, /^Move “Write the history essay draft” to /);
  assert.equal(await app.ev("document.querySelector('.tour-coach .tc-t').textContent"), 'Change things in your own words');

  const essay = await app.ev("taskbook.state.tasks.find((t) => t.content === 'Write the history essay draft').id");
  app.modelSays({ reply: 'Moved it.', actions: [{ type: 'update', id: essay, due: inDays(6) }] });
  await app.key('.ai-compose textarea', 'Enter');
  await app.until("!!document.querySelector('.tour-coach.done')");
  assert.equal(await app.ev("taskbook.state.tasks.find((t) => t.content === 'Write the history essay draft').due.date"), inDays(6));
  assert.equal(await app.ev("document.querySelector('.tour-coach .tc-t').textContent"), 'Next: Break a big task into steps');
  await app.until("document.querySelector('.sbt-n')?.textContent === '2/6'");          // the sidebar redraws on the next frame
});

test('regression: "Call mum 3pm" typed in Today stays in Today', { skip, timeout: 30000 }, async () => {
  await app.ev("taskbook.state.ui.aiPanel = null; taskbook.state.ui.view = { type: 'today' }; taskbook.emit(); true");
  await app.until("document.querySelector('.page-title')?.textContent.startsWith('Today')");
  await app.ev("document.activeElement?.blur(); true");
  await app.key(null, 'q');
  await app.until("!!document.querySelector('.cmdk.quickadd .ci')");
  await app.type('.cmdk.quickadd .ci', 'Call mum 3pm');
  await app.key('.cmdk.quickadd .ci', 'Enter');
  await app.until("taskbook.state.tasks.some((t) => t.content === 'Call mum')");
  const t = await app.ev("taskbook.state.tasks.find((t) => t.content === 'Call mum').due");
  assert.equal(t.time, '15:00');
  assert.equal(t.date, ymd(new Date()), 'dated today, so it is still in Today');
  await app.until("[...document.querySelectorAll('.task .t-title')].some((n) => n.textContent === 'Call mum')");
});

test('what the guided start learned is in Settings, as answers Assist remembers', { skip, timeout: 30000 }, async () => {
  await app.ev("document.activeElement?.blur(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true })); true");
  await app.until("!!document.querySelector('.cmdk input')");
  await app.type('.cmdk input', 'settings');
  await app.click('.cmdk .r', 'Settings');
  await app.until("[...document.querySelectorAll('.ai-tab')].some((b) => b.textContent === 'Assistant')");
  await app.click('.ai-tab', 'Assistant');
  await app.until("!!document.querySelector('.mem-row')");
  const notes = await app.ev("[...document.querySelectorAll('.mem-row')].map((r) => [r.querySelector('input').value, r.querySelector('.mem-src').textContent])");
  assert.deepEqual(notes.map((n) => n[1]), ['You answered', 'You answered']);
  assert.match(notes[0][0], /^Uses Taskbook for school/);
  assert.match(notes[1][0], /^Usually gets things done /);
  await app.key(null, 'Escape');
});

test('nothing anyone typed leaves the browser in the usage counts', { skip, timeout: 30000 }, async () => {
  await app.ev("dispatchEvent(new Event('pagehide')); true");
  await app.sleep(500);
  const counts = app.sent.filter((s) => s.path.startsWith('/api/metrics') || s.path === '/api/visit');
  assert.ok(counts.length > 0, 'counts were sent');
  const words = ['essay', 'bio', 'Biology', 'mum', 'History', 'new-student'];
  const leaked = words.filter((w) => counts.some((s) => s.body.toLowerCase().includes(w.toLowerCase())));
  assert.deepEqual(leaked, []);
});

test('leaving the guided start before Assist has planned anything asks first, and offers the way to Assist', { skip, timeout: 30000 }, async () => {
  await app.ev("taskbook.onboard(); true");
  await app.until("document.querySelector('.ob-title')?.textContent === 'What will you use Taskbook for?'");
  await app.click('.ob-top .btn', 'Skip setup');
  assert.equal(await title(), 'Leave before Assist plans your week?');
  await app.until("document.activeElement?.textContent === 'Plan my week with Assist'");   // staying is the button in focus
  await app.click('.ob-foot .btn', 'Plan my week with Assist');
  assert.equal(await title(), 'What’s on your plate?', 'straight to the brain dump');
  await app.click('.ob-foot .btn', 'Skip this');
  assert.equal(await title(), 'Skip planning with Assist?');
  await app.key('.ob', 'Escape');
  assert.equal(await title(), 'What’s on your plate?', 'Esc stays');
  await app.click('.ob-foot .btn', 'Skip this');
  await app.click('.ob-foot .btn', 'Skip anyway');
  assert.equal(await title(), 'You’re set');
  await app.click('.ob-foot .btn', 'Open Taskbook');
  await app.until("!document.querySelector('.ob')");
});

test('no errors were thrown in the page', { skip }, () => assert.deepEqual(app.errors.filter((e) => !/Failed to fetch/.test(e)), []));
