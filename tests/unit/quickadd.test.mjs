/* ---------------------------------------------------------------
   Quick add's parser (src/nlp.js parseQuickAdd) · unit, black-box

   Written from what Taskbook tells its users, not from the code: the
   landing page's "Type it the way you'd say it" (a deadline in braces,
   "every weekday" repeats, "9-10am" is a time and a length, "// …" is a
   note), quick add's own placeholder, and the example in the project's
   spec. The clock is Thursday 12 November 2026 (tests/setup.mjs).
   --------------------------------------------------------------- */
import '../setup.mjs';
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshState } from '../helpers.mjs';
import { parseQuickAdd, onADay } from '../../src/nlp.js';
import { state, addProject, addLabel, getProject } from '../../src/store.js';

beforeEach(() => { freshState(); addProject({ name: 'Work' }); addLabel('deep'); });
afterEach(freshState);

// #region black-box
test('the placeholder example: "Draft brief tomorrow at 2pm p1 #Work @deep for 90m"', () => {
  const t = parseQuickAdd('Draft brief tomorrow at 2pm p1 #Work @deep for 90m');
  assert.equal(t.content, 'Draft brief');
  assert.deepEqual(t.due, { date: '2026-11-13', time: '14:00' });
  assert.equal(t.priority, 1);
  assert.equal(getProject(t.projectId).name, 'Work');
  assert.deepEqual(t.labels, ['deep']);
  assert.equal(t.duration, 90);
});
// #endregion

test('the spec example: "tomorrow at 2pm for 90m every other friday" repeats', () => {
  const t = parseQuickAdd('Call the bank tomorrow at 2pm for 90m every other friday');
  assert.equal(t.content, 'Call the bank');
  assert.equal(t.due.date, '2026-11-13');
  assert.equal(t.due.time, '14:00');
  assert.equal(t.due.recurring, 'every other friday');
  assert.equal(t.duration, 90);
});

test('a deadline in braces is a deadline, not a due date', () => {
  const t = parseQuickAdd('Submit essay {nov 20}');
  assert.equal(t.content, 'Submit essay');
  assert.equal(t.deadline, '2026-11-20');
  assert.equal(t.due, null);
});

test('a deadline whose day has passed this year means next year', () => {
  assert.equal(parseQuickAdd('Submit essay {oct 20}').deadline, '2027-10-20');
});

test('"every weekday" repeats, starting today', () => {
  const t = parseQuickAdd('Standup every weekday');
  assert.equal(t.content, 'Standup');
  assert.equal(t.due.recurring, 'every weekday');
  assert.equal(t.due.date, '2026-11-12');
});

test('"9-10am" is a start time and an hour', () => {
  const t = parseQuickAdd('Team sync tomorrow 9-10am');
  assert.equal(t.due.time, '09:00');
  assert.equal(t.duration, 60);
});

test('everything after " // " is the description', () => {
  const t = parseQuickAdd('Review PR // check the migration twice');
  assert.equal(t.content, 'Review PR');
  assert.equal(t.description, 'check the migration twice');
});

test('a #Project that doesn\'t exist yet is offered as a new one', () => {
  const t = parseQuickAdd('Fix bug #Garden');
  assert.equal(t.content, 'Fix bug');
  assert.equal(t._newProject, 'Garden');
  assert.equal(state.projects.some((p) => p.name === 'Garden'), false, 'parsing alone makes nothing');
});

test('plain words stay plain: no date, no priority, no project', () => {
  const t = parseQuickAdd('Buy milk');
  assert.deepEqual([t.content, t.due, t.priority, t.projectId, t.labels], ['Buy milk', null, 4, null, []]);
});

// Regression: in the Today view, "Call mum 3pm" was saved with a time and no date, so it left Today.
test('regression: a time with no day lands on the day it was typed for', () => {
  const t = parseQuickAdd('Call mum 3pm');
  assert.deepEqual(t.due, { time: '15:00' }, 'the parser leaves the day to the caller');
  assert.deepEqual(onADay(t.due), { time: '15:00', date: '2026-11-12' }, 'no day given: today');
  assert.deepEqual(onADay(t.due, '2026-11-20'), { time: '15:00', date: '2026-11-20' }, 'typed in a list for another day: that day');
  assert.equal(onADay(null), null);
});

// Regression, found by tests/adversarial/fuzz.test.mjs: a typed date that doesn't exist was kept or rolled over.
test('regression: a date that doesn\'t exist isn\'t taken as one', () => {
  for (const s of ['Pay rent 2026-13-01', 'Pay rent 2026-02-31', 'Pay rent feb 30', 'Pay rent 13/45']) {
    const t = parseQuickAdd(s);
    assert.equal(t.due, null, s);
    assert.ok(t.content.startsWith('Pay rent'), s);
  }
  assert.equal(parseQuickAdd('Pay rent 2028-02-29').due.date, '2028-02-29', 'a real leap day still is one');
  assert.equal(parseQuickAdd('Pay rent 12/25').due.date, '2026-12-25');
});
