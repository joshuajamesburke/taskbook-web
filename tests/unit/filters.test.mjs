/* ---------------------------------------------------------------
   The filter language (src/filters.js) · unit, black-box

   From the examples Taskbook shows users when they make a filter
   (FILTER_EXAMPLES) and the landing page's "@deep & no date". The last
   test is a regression: a filter that doesn't parse used to match every
   task instead of being refused.
   --------------------------------------------------------------- */
import '../setup.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshState } from '../helpers.mjs';
import { runFilter, validateFilter } from '../../src/filters.js';
import { addTask, addProject, addLabel } from '../../src/store.js';

const names = (q) => runFilter(q).map((t) => t.content).sort();

before(() => {
  freshState();
  const work = addProject({ name: 'Work' });
  addLabel('deep'); addLabel('waiting');
  addTask({ content: 'Design review', labels: ['deep'], projectId: work.id, duration: 180 });
  addTask({ content: 'Write the plan', labels: ['deep'], due: { date: '2026-11-13' }, projectId: work.id });
  addTask({ content: 'Pay rent', priority: 1, due: { date: '2026-11-12' } });
  addTask({ content: 'Return library books', due: { date: '2026-11-01' } });
  addTask({ content: 'Hear back from Sam', labels: ['waiting'], projectId: work.id });
});
after(freshState);

test('"@deep & no date": deep work that still needs scheduling', () => assert.deepEqual(names('@deep & no date'), ['Design review']));
test('"today | overdue": everything on your plate right now', () => assert.deepEqual(names('today | overdue'), ['Pay rent', 'Return library books']));
test('"7 days & p1": urgent work in the coming week', () => assert.deepEqual(names('7 days & p1'), ['Pay rent']));
test('"##Work & !@waiting": work not blocked on someone else', () => assert.deepEqual(names('##Work & !@waiting'), ['Design review', 'Write the plan']));
test('"duration > 120": big rocks', () => assert.deepEqual(names('duration > 120'), ['Design review']));
test('brackets group', () => assert.deepEqual(names('(today | overdue) & p1'), ['Pay rent']));

// #region regression
test('regression: a filter that doesn\'t parse is refused, and matches nothing', () => {
  for (const q of ['((((', '&&&|||', 'p1 & (today', ')']) {
    assert.equal(validateFilter(q).ok, false, `"${q}" should be refused`);
    assert.deepEqual(runFilter(q), [], `"${q}" should match nothing`);
  }
});
// #endregion
