/* ---------------------------------------------------------------
   The metrics dashboard's arithmetic (src/dashboard/report.js) · unit, white-box

   Hand-worked against the code's windows: "back within a week" counts
   only accounts old enough to have had the week, a week of the cohort
   table still in progress is blank rather than a drop, visitor rows
   ("v." codes) never count as accounts, and the funnel's last step comes
   from the accounts, not from the same visitors.
   --------------------------------------------------------------- */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, buildVisitReport, pct } from '../../src/dashboard/report.js';

const R = (pid, day, counts = {}, snapshot = {}) => ({ pid, day, counts, snapshot });
const V = (pid, day, counts, snapshot = {}) => R('v.' + pid, day, counts, snapshot);
const rows = [
  R('a', '2026-11-01', { open: 1, ask: 2, ask_applied: 2, ask_undone: 1, ai_claude: 2, ob_start: 1, ob_step_2: 1, add_ai: 3 }, { device: 'phone', ai_made_30: 4, ai_done_30: 1, ai_fixed_30: 1 }),
  R('a', '2026-11-03', { open: 1, view_today: 2, cmd_brief: 1, ai_claude: 1, ai_fail: 1 }, { device: 'computer', ai_made_30: 10, ai_done_30: 5, ai_fixed_30: 2 }),
  R('b', '2026-11-01', { open: 1, add_manual: 2, ob_start: 1, ob_skip: 1 }, { device: 'phone' }),
  R('c', '2026-10-20', { open: 1 }), R('c', '2026-10-28', { open: 1 }), R('c', '2026-11-08', { open: 1, ai_limit: 1, ai_shared: 26 }, { device: 'computer' }),
  R('d', '2026-11-08', { open: 1, q_answered: 3, q_skipped: 1 }),
  R('old', '2026-08-01', { open: 1, ask: 9 }),
  V('x', '2026-11-05', { lp_view: 2, lp_engaged: 1, lp_cta_hero: 1, gate_view: 1, signup: 1, signup_google: 1, signup_day0: 1 }, { source: 'school', ref: 'class' }),
  V('y', '2026-11-05', { lp_view: 1 }, { source: 'search' }),
  V('y', '2026-11-07', { lp_view: 1, lp_engaged: 1 }, { source: 'search' }),
  V('z', '2026-11-08', { signin_returning: 1 }),
];
const opts = { days: 30, today: '2026-11-09' };

// #region white-box
test('back within a week counts only accounts that have had a week', () => {
  const r = buildReport(rows, opts);
  assert.deepEqual(r.cameBack, { n: 1, of: 3 }, 'a, b and c are old enough; only a came back');
});
test('a week of the cohort table still in progress is blank, not a drop', () => {
  const week = buildReport(rows, opts).cohorts.find((c) => c.week === '2026-10-19');
  assert.deepEqual(week.weeks, [{ n: 1, of: 1 }, { n: 1, of: 1 }, null, null]);
});
// #endregion

test('visitor rows never count as accounts, and accounts outside the range don\'t either', () => {
  const r = buildReport(rows, opts);
  assert.equal(r.active, 4);
  assert.equal(buildReport(rows, { ...opts, days: 7 }).active, 3);
});
test('rates carry their counts', () => {
  const r = buildReport(rows, opts);
  assert.deepEqual([r.assist.undone, r.assist.answered, r.assist.failed], [{ n: 1, of: 2 }, { n: 3, of: 4 }, { n: 1, of: 29 }]);
  assert.deepEqual(r.assist.tasksDone, { n: 5, of: 10 }, 'the latest snapshot wins');
  assert.equal(pct({ n: 1, of: 3 }), 33);
  assert.equal(pct({ n: 0, of: 0 }), null, 'no base, no percentage');
});
test('with few accounts the dashboard says so rather than draw a conclusion', () => {
  const r = buildReport(rows, opts);
  assert.equal(r.readouts.length, 1);
  assert.match(r.readouts.at(0).text, /Only 4 active accounts/);
});
test('the visitor funnel, sources and link tags', () => {
  const v = buildVisitReport(rows, opts, buildReport(rows, opts));
  assert.equal(v.visitors, 2, 'a row holding only a returning sign-in is an existing user, not a visitor');
  assert.deepEqual(v.converted, { n: 1, of: 2 });
  assert.equal(v.funnel.at(-1).label, 'Used Assist (new accounts)');
  assert.deepEqual(v.sources.map((s) => [s.key, s.visitors, s.signups]), [['school', 1, 1], ['search', 1, 0]]);
  assert.deepEqual(v.refs.map((s) => s.label), ['class']);
});
test('the Assist tour, and how many asked “skip Assist?” stayed, are counted by account', () => {
  const r = buildReport([
    R('a', '2026-11-02', { open: 1, ob_skip_asked: 2, ob_skip_back: 1, tour_start: 1, tour_timeblock: 1, tour_ask: 1 }),
    R('a', '2026-11-03', { open: 1, tour_breakdown: 1 }),
    R('b', '2026-11-02', { open: 1, ob_skip_asked: 1, tour_start: 1, tour_hide: 1 }),
    R('c', '2026-11-02', { open: 1 }),
  ], opts);
  assert.deepEqual(r.skipSaved, { n: 1, of: 2 }, 'a stayed (twice asked, once back), b left');
  const step = (label) => r.tour.steps.find((x) => x.label === label);
  assert.deepEqual([step('Started').n, step('Started').of], [2, 2]);
  assert.equal(step('Planned their week').n, 1);
  assert.equal(step('Broke a task into steps').n, 1, 'a second day counts toward the same account');
  assert.equal(step('Finished the tour').n, 0);
  assert.equal(r.tour.hid, 1);
});

test('no rows: nothing breaks and no rate is invented', () => {
  const r = buildReport([], opts);
  assert.equal(r.active, 0);
  assert.equal(pct(r.cameBack), null);
});
