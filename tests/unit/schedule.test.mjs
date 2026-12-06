/* ---------------------------------------------------------------
   The scheduler (src/ai/schedule.js) · unit, white-box

   Written from the code. planSchedule splits long work evenly
   (sessionTarget), takes a gap only if it holds a whole session and
   leaves no remainder under 25 minutes (pickSlot's strict pass), falls
   back to any gap when the week is too cut up (the second pass), caps
   deep work per day, never uses the part of today that has gone
   (freeSlots), and treats a task with a set time as taken.
   Working hours are the defaults: 9:00–17:30, lunch 12:30–13:15.
   --------------------------------------------------------------- */
import '../setup.mjs';
import { setHour } from '../setup.mjs';
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshState } from '../helpers.mjs';
import { planSchedule, sessionTarget, freeSlots } from '../../src/ai/schedule.js';
import { addTask } from '../../src/store.js';
import { hhmmToMin } from '../../src/util.js';

const MON = '2026-11-16';
const len = (b) => hhmmToMin(b.end.slice(11)) - hhmmToMin(b.start.slice(11));
const at = (b) => b.start.slice(11);

beforeEach(() => { freshState(); setHour(9); });
afterEach(() => { freshState(); setHour(9); });

// #region white-box
test('long work splits into even sessions: the boundaries around 90 minutes', () => {
  assert.equal(sessionTarget(20), 20);
  assert.equal(sessionTarget(90), 90, '90 is one session');
  assert.equal(sessionTarget(91), 45, 'one minute more is two even halves, not 90 and 1');
  assert.equal(sessionTarget(100), 50, 'two 50s, not a 90 and an orphan 10');
  assert.equal(sessionTarget(240), 80);
});

test('a gap too small for a whole session is passed over, not filled with a scrap', () => {
  const t = addTask({ content: 'Build the presentation slides', duration: 240, energy: 'deep' });
  const { blocks } = planSchedule([t], { from: MON, days: 5 });
  assert.deepEqual(blocks.map(len), [80, 80, 80], 'three whole sessions, no 30-minute piece');
  assert.equal(blocks.some((b) => b.day === MON && at(b) === '12:00'), false, 'the 30 minutes before lunch are left empty');
});
// #endregion

test('no session is shorter than 25 minutes when the week has room', () => {
  const tasks = [120, 45, 200, 15, 75].map((d, i) => addTask({ content: `Task ${i}`, duration: d, energy: 'light' }));
  const { blocks } = planSchedule(tasks, { from: MON, days: 5 });
  for (const b of blocks) if (b.task.duration >= 25) assert.ok(len(b) >= 25, `${b.task.content} got a ${len(b)}-minute scrap`);
  for (const t of tasks) assert.equal(blocks.filter((b) => b.task === t).reduce((s, b) => s + len(b), 0), t.duration, `${t.content} placed in full`);
});

test('a week cut into short gaps still gets its work placed (the fallback pass)', () => {
  // meetings every hour on the hour leave 50-minute gaps (10 minutes' break after each)
  for (let h = 9; h < 17; h++) if (h !== 12) addTask({ content: `Meeting ${h}`, due: { date: MON, time: `${String(h).padStart(2, '0')}:50` }, duration: 10 });
  const t = addTask({ content: 'Long essay', duration: 150, energy: 'light' });
  const { blocks, unplaced } = planSchedule([t], { from: MON, days: 1 });
  assert.equal(unplaced.length, 0);
  assert.equal(blocks.reduce((s, b) => s + len(b), 0), 150);
});

test('a task with a set time is an appointment: other work goes around it', () => {
  addTask({ content: 'Dentist', due: { date: MON, time: '09:00' }, duration: 60 });
  const t = addTask({ content: 'Write report', duration: 60, energy: 'deep' });
  const { blocks } = planSchedule([t], { from: MON, days: 1 });
  assert.ok(hhmmToMin(at(blocks.at(0))) >= hhmmToMin('10:00'), `placed at ${at(blocks.at(0))}, on top of the dentist`);
});

test('deep work stops at the daily cap of 4 hours', () => {
  const a = addTask({ content: 'Thesis chapter', duration: 240, energy: 'deep' });
  const b = addTask({ content: 'Grant draft', duration: 180, energy: 'deep' });
  const { blocks } = planSchedule([a, b], { from: MON, days: 5 });
  const monday = blocks.filter((x) => x.day === MON).reduce((s, x) => s + len(x), 0);
  assert.ok(monday <= 240, `${monday} minutes of deep work on Monday`);
});

test('the part of today that has gone is not free', () => {
  setHour(15);
  const slots = freeSlots('2026-11-12');
  assert.ok(slots.every(([s]) => s >= hhmmToMin('15:00')), JSON.stringify(slots));
  setHour(9);
  assert.equal(freeSlots('2026-11-12').at(0).at(0), hhmmToMin('09:00'));
});

test('weekends are not working days', () => {
  assert.deepEqual(freeSlots('2026-11-14'), []);
});
