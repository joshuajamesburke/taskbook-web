/* ---------------------------------------------------------------
   Trying before signing up, counted (src/visit.js, src/dashboard/report.js) · unit, white-box

   A trial is still a visitor: it is counted once as started, and only
   saving it is the sign-up, even though the account it saves was made
   when the trial began (older than the half hour that otherwise tells a
   new account from an old one). Someone who tried it and then signed in
   to an account they already had is a returning user, not a sign-up.
   The dashboard turns those counts into the trial's own funnel and a
   table by the week visitors first came, which is the before and after
   of the change.
   --------------------------------------------------------------- */
import '../setup.mjs';
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { noteSignedIn, isMember } from '../../src/visit.js';
import { buildReport, buildVisitReport } from '../../src/dashboard/report.js';

let sent, real;
beforeEach(() => {
  localStorage.clear();
  sent = [];
  real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => { sent.push(JSON.parse(init.body).counts); return new Response('{}'); };
});
afterEach(() => { globalThis.fetch = real; });
const counted = () => Object.assign({}, ...sent);

test('starting a trial counts once, however often the app sees it, and leaves the browser a visitor', () => {
  noteSignedIn({ fresh: true, provider: 'email', trial: true });
  noteSignedIn({ fresh: true, provider: 'email', trial: true });
  noteSignedIn({ fresh: false, provider: 'email', trial: true });
  assert.deepEqual(counted(), { trial_start: 1 });
  assert.equal(isMember(), false, 'not a member until it is saved');
});

test('saving a trial is the sign-up, even when the trial began days ago', () => {
  noteSignedIn({ fresh: true, provider: 'email', trial: true });
  noteSignedIn({ fresh: false, provider: 'google', saved: 'linked' });
  assert.deepEqual(counted(), { trial_start: 1, trial_saved: 1, signup: 1, signup_google: 1, signup_day0: 1 });
  assert.equal(isMember(), true);
});

test('trying it, then signing in to an account you already had, is not a sign-up', () => {
  noteSignedIn({ fresh: true, provider: 'email', trial: true });
  noteSignedIn({ fresh: false, provider: 'email', saved: 'switched' });
  const c = counted();
  assert.equal(c.signup, undefined);
  assert.equal(c.trial_saved, undefined);
  assert.equal(c.signin_returning, 1);
});

const R = (pid, day, counts = {}, snapshot = {}) => ({ pid, day, counts, snapshot });
const V = (pid, day, counts) => R('v.' + pid, day, counts);
const opts = { days: 30, today: '2026-11-12' };
const rows = [
  // the week of 26 October, before trials: one of two visitors signed up through the sign-in screen
  V('a', '2026-10-27', { lp_view: 1, lp_cta_hero: 1, gate_view: 1, signup: 1, signup_google: 1 }),
  V('b', '2026-10-28', { lp_view: 1, lp_cta_top: 1, gate_view: 1 }),
  // the week of 9 November, with trials: three tried it, two planned a week, one saved it
  V('c', '2026-11-09', { lp_view: 1, lp_cta_hero: 1, trial_start: 1, trial_planned: 1, save_shown: 1, save_email: 1, trial_saved: 1, signup: 1, signup_email: 1 }),
  V('d', '2026-11-10', { lp_view: 1, lp_cta_end: 1, trial_start: 1, trial_planned: 1, save_shown: 1 }),
  V('e', '2026-11-10', { lp_view: 1, lp_cta_hero: 1, trial_start: 1 }),
  V('f', '2026-11-11', { lp_view: 1, lp_signin_top: 1, gate_view: 1 }),
  V('g', '2026-11-11', { lp_view: 1, lp_cta_hero: 1, trial_fail: 1, gate_view: 1 }),
  // accounts: one saved, one still on a trial
  R('acct1', '2026-11-09', { open: 1, ob_start: 1, ob_planned: 1 }, { trial: false }),
  R('acct2', '2026-11-10', { open: 1, ob_start: 1, ob_planned: 1 }, { trial: true }),
];

test('the trial’s own funnel, of the visitors who started one', () => {
  const v = buildVisitReport(rows, opts, buildReport(rows, opts));
  assert.deepEqual(v.trial.steps.map((s) => [s.label, s.n, s.of]), [
    ['Started a trial', 3, 3], ['Assist planned a week in it', 2, 3], ['Were offered a save', 2, 3], ['Saved it to an account', 1, 3],
  ]);
  assert.equal(v.trial.failed, 1);
  assert.equal(v.trial.email, 1);
  assert.ok(v.readouts.some((x) => x.text === '1 of 3 trials was saved to an account.'));
  const step = v.funnel.find((s) => s.label === 'Started a trial or reached sign-in');
  assert.equal(step.n, 7, 'a trial stands in for the sign-in screen it skipped');
});

test('by the week visitors first came: the before and after of the change', () => {
  const v = buildVisitReport(rows, opts);
  assert.deepEqual(v.weeks, [
    { week: '2026-11-09', visitors: 5, pressed: 4, trials: 3, signups: 1 },
    { week: '2026-10-26', visitors: 2, pressed: 2, trials: 0, signups: 1 },
  ], 'Sign in in the top bar is not Get started');
});

test('accounts still on a trial are counted as accounts, and said to be trials', () => {
  const r = buildReport(rows, opts);
  assert.equal(r.active, 2);
  assert.equal(r.trials, 1);
  assert.equal(r.funnel.at(-1).n, 2, 'the guided start counts the trial too');
});
