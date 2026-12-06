/* ---------------------------------------------------------------
   Recurrence (src/recur.js nextOccurrence) · unit, white-box

   From reading the code: months are probed outward and the day clamped
   to the month's last day, a year rule walks whole years, an "nth
   weekday" can be the last one (n = -1), and the answer is always
   strictly after the day it starts from. Each test sits on one of those
   edges.
   --------------------------------------------------------------- */
import '../setup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRecurrence, nextOccurrence } from '../../src/recur.js';

const next = (phrase, from) => nextOccurrence({ recurring: phrase }, from);

// #region white-box
test('the 31st of a month that has 30 days falls on the 30th, then goes back to the 31st', () => {
  assert.equal(next('every 31st', '2026-03-31'), '2026-04-30');
  assert.equal(next('every 31st', '2026-04-30'), '2026-05-31');
});

test('the 31st in February: 28 days in a common year, 29 in a leap year', () => {
  assert.equal(next('every 31st', '2027-01-31'), '2027-02-28');
  assert.equal(next('every 31st', '2028-01-31'), '2028-02-29');
});

test('February 29th waits for the next leap year', () => {
  assert.equal(next('every feb 29', '2027-03-01'), '2028-02-29');
});
// #endregion

test('the next date is strictly after the start, never the start itself', () => {
  assert.equal(next('every day', '2026-11-12'), '2026-11-13');
  assert.equal(next('every thursday', '2026-11-12'), '2026-11-19', 'a Thursday starting on a Thursday is a week on');
});

test('"every other friday" skips a week', () => {
  assert.equal(next('every other friday', '2026-11-12'), '2026-11-20');
});

test('"every weekday" goes from Friday to Monday', () => {
  assert.equal(next('every weekday', '2026-11-13'), '2026-11-16');
});

test('"every last friday" and "every first monday" of the month', () => {
  assert.equal(next('every last friday', '2026-11-27'), '2026-12-25');
  assert.equal(next('every first monday', '2026-11-12'), '2026-12-07');
});

test('words that only look like a rule are not one', () => {
  for (const s of ['every', 'everything bagel', 'every so often', 'tomorrow']) assert.equal(parseRecurrence(s), null, s);
});
