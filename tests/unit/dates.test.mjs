/* Date helpers (src/util.js) · unit. Every date in the app goes through these, so their edges matter most:
   daylight saving (1 November 2026 in Los Angeles is 25 hours long), month ends, and durations. */
import '../setup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, dayDiff, startOfWeek, fmtDur, fmtDate, fmtTime, hhmmToMin, minToHhmm, today, dateTone } from '../../src/util.js';

test('today is the pinned Thursday', () => assert.equal(today(), '2026-11-12'));

test('adding days across the end of daylight saving still moves whole days', () => {
  assert.equal(addDays('2026-10-31', 1), '2026-11-01');
  assert.equal(addDays('2026-10-31', 2), '2026-11-02');
  assert.equal(dayDiff('2026-11-02', '2026-10-31'), 2);
});

test('adding days across a month and a year end', () => {
  assert.equal(addDays('2026-01-31', 1), '2026-02-01');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
});

test('weeks start on Monday by default, Sunday when asked', () => {
  assert.equal(startOfWeek('2026-11-12'), '2026-11-09');
  assert.equal(startOfWeek('2026-11-12', 0), '2026-11-08');
  assert.equal(startOfWeek('2026-11-09'), '2026-11-09', 'a Monday is its own week start');
});

test('durations read the way people say them', () => {
  assert.deepEqual([fmtDur(0), fmtDur(45), fmtDur(60), fmtDur(90), fmtDur(405)], ['', '45m', '1h', '1h 30m', '6h 45m']);
});

test('dates read relative to today within a week', () => {
  assert.deepEqual([fmtDate('2026-11-12'), fmtDate('2026-11-13'), fmtDate('2026-11-11'), fmtDate('2026-11-16'), fmtDate('2026-11-30')],
    ['Today', 'Tomorrow', 'Yesterday', 'Monday', 'Nov 30']);
});

test('a date is coloured by how near it is, and purple exactly where it is named by its weekday', () => {
  const days = ['2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14', '2026-11-18', '2026-11-19', '2027-01-04'];
  assert.deepEqual(days.map(dateTone), ['overdue', 'today', 'tomorrow', 'week', 'week', null, null]);
  for (const d of days.slice(3)) assert.equal(dateTone(d) === 'week', /day$/.test(fmtDate(d)), d);
  assert.equal(dateTone(null), null);
});

test('times on a 12-hour clock, and minutes back and forth', () => {
  assert.deepEqual([fmtTime('00:00'), fmtTime('09:30'), fmtTime('12:00'), fmtTime('17:45')], ['12 AM', '9:30 AM', '12 PM', '5:45 PM']);
  assert.equal(hhmmToMin('17:45'), 1065);
  assert.equal(minToHhmm(1065), '17:45');
  assert.equal(minToHhmm(1440 + 30), '00:30', 'past midnight wraps');
});
