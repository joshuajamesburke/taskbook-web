/* ---------------------------------------------------------------
   The plan review and its one-click fixes (src/ai/critique.js, engine.js) · unit, white-box

   Written from the code: each rule of the structural pass is given a
   plan built to trip it (and one built not to), and its fix is applied
   with applyFix to check that it does what its label says. The clock is
   Thursday 12 November 2026, so Friday is the 13th and the weekend is
   the 14th and 15th; working days and the 6½-hour day are the defaults.
   --------------------------------------------------------------- */
import '../setup.mjs';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshState } from '../helpers.mjs';
import { structuralPass, reasoningPass, healthScore, criticalPath, critique } from '../../src/ai/critique.js';
import { applyFix } from '../../src/ai/engine.js';
import { state, addTask, addProject, getTask, findCycles } from '../../src/store.js';

const FRI = '2026-11-13', SAT = '2026-11-14', MON = '2026-11-16', TUE = '2026-11-17', WED = '2026-11-18', THU = '2026-11-19';
const task = (content, more = {}) => addTask({ content, ...more }, { silent: true });
const codes = (fs) => fs.map((f) => f.code);
const find = (fs, code) => fs.find((f) => f.code === code);
const review = () => structuralPass(state.tasks);

beforeEach(() => { state.settings.aiMode = 'local'; freshState(); state.settings.aiMode = 'local'; state.settings.aiModeChosen = true; });

// #region white-box
test('more work than the days before the deadline hold is the planning fallacy, and its size sets the severity', () => {
  const p = addProject({ name: 'Grant', deadline: FRI });
  for (const c of ['Draft the budget', 'Write the narrative', 'Collect letters', 'Format the appendix']) task(c, { projectId: p.id, duration: 240 });
  const f = find(structuralPass(state.tasks, { project: p }), 'planning-fallacy');
  assert.ok(f, 'sixteen hours against two days of 6½');
  assert.equal(f.severity, 'med', '16h is 23% over 13h');
  assert.equal(f.fix.kind, 'triage');
  assert.equal(f.fix.payload.overBy, 16 * 60 - 2 * 390);
  task('Proofread it all', { projectId: p.id, duration: 240 }); task('Get it signed', { projectId: p.id, duration: 240 });
  assert.equal(find(structuralPass(state.tasks, { project: p }), 'planning-fallacy').severity, 'high', '24h is 85% over: past 60% it will bite');
});
// #endregion

test('a plan that fills almost all the time has no slack, and a comfortable one has neither finding', () => {
  const p = addProject({ name: 'Talk', deadline: FRI });
  task('Write the slides', { projectId: p.id, duration: 360 });
  task('Rehearse twice', { projectId: p.id, duration: 360 });
  assert.ok(codes(structuralPass(state.tasks, { project: p })).includes('no-slack'), '12h of 13h');
  freshState();
  const q = addProject({ name: 'Talk', deadline: FRI });
  task('Write the slides', { projectId: q.id, duration: 120 });
  const fs = codes(structuralPass(state.tasks, { project: q }));
  assert.ok(!fs.includes('no-slack') && !fs.includes('planning-fallacy'));
});

test('tasks over three hours are big rocks, over six hours they will bite, and breaking one down is the fix', () => {
  task('Write the literature review', { duration: 400 });
  task('Prepare the dataset', { duration: 200 });
  const rocks = review().filter((f) => f.code === 'big-rock');
  assert.deepEqual(rocks.map((f) => f.severity).sort(), ['high', 'med']);
  const fix = applyFix(rocks[0].fix);
  assert.deepEqual([fix.ok, fix.ui], [true, 'decompose'], 'decomposing is the panel\'s job, so the fix hands it over');
});

test('most tasks without an estimate is flagged, and the fix infers one for each', () => {
  for (const c of ['Email the landlord', 'Book the dentist', 'Write the cover letter', 'Read chapter 4']) task(c);
  task('Pay rent', { duration: 5 });
  const f = find(review(), 'no-estimates');
  assert.equal(f.title, '4 of 5 tasks have no time estimate');
  const res = applyFix(f.fix);
  assert.ok(res.ok);
  assert.ok(state.tasks.every((t) => t.duration > 0), 'every task now has a duration');
  assert.equal(getTask(state.tasks.find((t) => t.content === 'Pay rent').id).duration, 5, 'an estimate the user gave is left alone');
});

test('a topic instead of an action is vague, and unbounded words without an estimate have no stopping condition', () => {
  task('Work on the deck'); task('Misc'); task('Draft the intro paragraph', { duration: 30 });
  const vague = find(review(), 'vague-task');
  assert.deepEqual(vague.evidence.map((e) => e.text), ['Work on the deck', 'Misc']);
  const rewrite = applyFix(vague.fix);
  assert.equal(rewrite.ui, 'rewrite');
  assert.equal(rewrite.payload.items.length, 2);
  assert.ok(rewrite.payload.items.every((i) => i.suggestion && i.suggestion !== i.original), 'each comes with a concrete rewrite');

  freshState();
  task('Polish everything in the app'); task('Improve all the docs'); task('Optimise the build', { duration: 60 });
  const unbound = find(review(), 'unbounded-scope');
  assert.equal(unbound.evidence.length, 2, 'the one with an estimate already has its limit');
  const bounded = applyFix(unbound.fix);
  assert.equal(bounded.payload.items.length, 2);
});

test('a dependency loop is found, and dropping its weakest link leaves no loop', () => {
  const a = task('Design the schema', { due: { date: MON } });
  const b = task('Write the migrations', { due: { date: MON } });
  a.dependsOn = [b.id]; b.dependsOn = [a.id];
  const f = find(review(), 'cycle');
  assert.equal(f.severity, 'high');
  assert.ok(applyFix(f.fix).ok);
  assert.equal(findCycles().length, 0);
  assert.equal(a.dependsOn.length + b.dependsOn.length, 1, 'one link stays');
});

test('a task due before what it waits on is a deadline inversion; the fix moves it to the day after', () => {
  const b = task('Get the quote back', { due: { date: WED } });
  const t = task('Sign the contract', { due: { date: MON }, dependsOn: [b.id] });
  const f = find(review(), 'deadline-inversion');
  assert.equal(f.fix.payload.date, THU);
  applyFix(f.fix);
  assert.equal(t.due.date, THU);
});

test('dated work resting on an undated blocker is flagged, and the fix dates the blockers on working days from today', () => {
  const b1 = task('Get sign-off'), b2 = task('Order the parts');
  task('Assemble the prototype', { due: { date: TUE }, dependsOn: [b1.id, b2.id] });
  const f = find(review(), 'ghost-blocker');
  assert.deepEqual(f.fix.payload.taskIds.sort(), [b1.id, b2.id].sort());
  applyFix(f.fix);
  assert.deepEqual([b1.due.date, b2.due.date].sort(), ['2026-11-12', FRI], 'one today, the next on the following working day');
});

test('an undated task that three others wait on is a single point of failure, scheduled for tomorrow by its fix', () => {
  const hub = task('Approve the brand guide');
  for (const c of ['Design the site', 'Print the cards', 'Brief the agency']) task(c, { dependsOn: [hub.id], due: { date: THU } });
  const f = find(review(), 'spof');
  assert.ok(f);
  applyFix(f.fix);
  assert.equal(hub.due.date, FRI);
});

test('a chain of dependencies longer than the days left is a critical-path finding', () => {
  const p = addProject({ name: 'Move', deadline: FRI });
  const a = task('Pack the kitchen', { projectId: p.id, duration: 360 });
  const b = task('Load the van', { projectId: p.id, duration: 360, dependsOn: [a.id] });
  const c = task('Unpack at the new place', { projectId: p.id, duration: 360, dependsOn: [b.id] });
  const path = criticalPath(state.tasks, (t) => t.duration);
  assert.deepEqual(path.chain.map((t) => t.id), [a.id, b.id, c.id]);
  assert.equal(path.minutes, 1080);
  const f = find(structuralPass(state.tasks, { project: p }), 'critical-path');
  assert.equal(f.detail, 'Pack the kitchen → Load the van → Unpack at the new place');
});

test('a day over capacity is overloaded, and rebalancing moves the least urgent work to lighter days', () => {
  task('Write the report', { due: { date: MON }, duration: 300, priority: 1 });
  task('Clean the inbox', { due: { date: MON }, duration: 120, priority: 4 });
  task('Update the wiki', { due: { date: MON }, duration: 120, priority: 4 });
  const f = find(review(), 'overloaded-day');
  assert.equal(f.title, 'Monday holds 9h of work against a 6h 30m day');
  const res = applyFix(f.fix);
  assert.match(res.message, /^Moved \d task/);
  assert.equal(state.tasks.find((t) => t.content === 'Write the report').due.date, MON, 'the most urgent stays put');
  const left = state.tasks.filter((t) => t.due.date === MON).reduce((s, t) => s + t.duration, 0);
  assert.ok(left <= 390, `Monday is back within the day (${left} minutes)`);
});

test('work on days off is flagged, and three or more tasks in the last day before a deadline have no buffer', () => {
  for (const c of ['Mow the lawn', 'Clean the gutters', 'Fix the fence']) task(c, { due: { date: SAT } });
  assert.ok(codes(review()).includes('offday'));

  freshState();
  const p = addProject({ name: 'Essay', deadline: TUE });
  const a = task('Proofread the essay', { projectId: p.id, due: { date: MON } });
  const b = task('Submit the essay', { projectId: p.id, due: { date: TUE } });
  const f = find(structuralPass(state.tasks, { project: p }), 'no-buffer');
  applyFix(f.fix);
  // Monday and Tuesday less two days are Saturday and Sunday, so both go back to the Friday before
  assert.deepEqual([a.due.date, b.due.date], [FRI, FRI], 'two days earlier, and never onto the weekend');
});

test('a P1 on nearly everything is priority inflation; demoting keeps the top three', () => {
  for (let i = 0; i < 6; i++) task(`Task number ${i + 1} to finish`, { priority: 1, duration: 30 });
  task('Water the plants', { priority: 4, duration: 5 });
  const f = find(review(), 'priority-inflation');
  applyFix(f.fix);
  assert.equal(state.tasks.filter((t) => t.priority === 1).length, 3);
});

test('near-identical tasks are merged into the older one, keeping what the other adds', () => {
  const older = task('Email the venue about catering', { createdAt: Date.now() - 864e5, labels: ['wedding'] });
  const newer = task('Email the venue about the catering', { labels: ['urgent'], due: { date: FRI }, description: 'Ask about vegan options' });
  const waiting = task('Confirm the headcount', { dependsOn: [newer.id] });
  const f = find(review(), 'duplicates');
  applyFix(f.fix);
  assert.equal(getTask(newer.id), undefined);
  assert.deepEqual(older.labels, ['wedding', 'urgent']);
  assert.equal(older.due.date, FRI);
  assert.equal(older.description, 'Ask about vegan options');
  assert.deepEqual(waiting.dependsOn, [older.id], 'what waited on the copy now waits on the one kept');
});

test('undated tasks left for over three weeks are stale; a project with a deadline and undated work is flagged too', () => {
  const old = Date.now() - 30 * 864e5;
  for (const c of ['Learn Spanish', 'Sort the photos', 'Frame the poster']) task(c, { createdAt: old, duration: 30 });
  const f = find(review(), 'stale');
  assert.deepEqual(applyFix(f.fix).ui, 'review');

  freshState();
  const p = addProject({ name: 'Website', deadline: '2026-12-15', goal: 'Ship the new site' });
  for (const c of ['Write the copy', 'Choose the photos', 'Set up hosting']) task(c, { projectId: p.id, duration: 60 });
  const u = find(structuralPass(state.tasks, { project: p }), 'undated-work');
  const plan = applyFix(u.fix);
  assert.equal(plan.ui, 'schedule');
  assert.equal(plan.payload.tasks.length, 3);
});

test('a build with no testing or definition of done is missing those phases, and adding them puts the steps in', () => {
  const p = addProject({ name: 'Build the checkout API' });
  for (const c of ['Build the cart endpoint', 'Implement the payment client', 'Code the order model', 'Deploy the service']) task(c, { projectId: p.id, duration: 120 });
  const gaps = structuralPass(state.tasks, { project: p }).filter((f) => f.code === 'missing-phase');
  assert.ok(gaps.some((f) => /verification/.test(f.title)), gaps.map((f) => f.title).join('; '));
  const before = state.tasks.length;
  const res = applyFix(gaps[0].fix);
  assert.equal(res.ui, 'refresh');
  assert.ok(state.tasks.length > before);
  assert.ok(state.tasks.slice(before).every((t) => t.projectId === p.id && t.aiMeta?.generated));
});

test('the reasoning pass names sunk cost and a false dilemma in a goal, with the phrase that tripped it', () => {
  const p = addProject({ name: 'Atlas' });
  const fs = reasoningPass([
    { text: "We've already invested three months, so we can't waste that work.", source: 'project goal', projectId: p.id },
    { text: 'Either we ship on time or the quarter is lost.', source: 'project goal', projectId: p.id },
    { text: 'Buy milk', taskId: 'x', source: 'task' },
  ]);
  assert.deepEqual(codes(fs).slice(0, 2).sort(), ['false-dilemma', 'sunk-cost']);
  assert.equal(find(fs, 'sunk-cost').fix.kind, 'editProject');
  assert.match(find(fs, 'sunk-cost').detail, /already invested/i);
});

test('the health score saturates: one high finding costs more than the tenth, and an empty plan scores 100', () => {
  const tasks = [{ due: { date: FRI }, duration: 30 }, {}];
  const one = healthScore([{ severity: 'high' }], tasks);
  const two = healthScore([{ severity: 'high' }, { severity: 'high' }], tasks);
  const ten = healthScore(Array(10).fill({ severity: 'high' }), tasks);
  const eleven = healthScore(Array(11).fill({ severity: 'high' }), tasks);
  assert.ok(one - two > ten - eleven, `the second high finding costs more (${one - two}) than the eleventh (${ten - eleven})`);
  assert.equal(healthScore([], []), 100);
  assert.ok(ten >= 3);
});

test('a whole review on the on-device engine ranks what will bite first and says so', async () => {
  const p = addProject({ name: 'Launch', deadline: FRI, goal: 'Either we launch Friday or we lose the client.' });
  task('Build all the screens', { projectId: p.id, duration: 600 });
  task('Work on the deck', { projectId: p.id });
  const r = await critique({ project: p });
  assert.equal(r.source, 'local');
  assert.equal(r.findings[0].severity, 'high');
  assert.match(r.summary, /^\*\*Launch\*\* scores \*\*\d+\/100\*\*\. \*\*\d issues? that will bite\*\*/);
  assert.ok(r.findings.some((f) => f.code === 'false-dilemma'));
});

test('a fix that isn\'t one is refused, and so is a missing one', () => {
  assert.deepEqual(applyFix(null), { ok: false });
  assert.equal(applyFix({ kind: 'teleport' }).ok, false);
  assert.equal(applyFix({ kind: 'setDue', payload: { taskId: 'gone' } }).ok, false);
  assert.equal(applyFix({ kind: 'breakCycle', payload: { cycle: ['a'] } }).ok, false);
  for (const kind of ['openTask', 'triage', 'editProject']) assert.equal(applyFix({ kind, payload: {} }).ui, kind === 'triage' ? 'triage' : kind);
});
