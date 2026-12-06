/* ---------------------------------------------------------------
   Thousands of hostile inputs · adversarial

   Everything a user types goes through quick add's parser, the filter
   language and the recurrence parser. These tests feed each one 3,000
   inputs built from the characters and words that mean something to
   them, mixed with emoji, control characters and nonsense, from a
   fixed seed so a failure can be replayed. Nothing may throw, and
   what comes back must be well formed.
   --------------------------------------------------------------- */
import '../setup.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshState } from '../helpers.mjs';
import { parseQuickAdd } from '../../src/nlp.js';
import { compileFilter } from '../../src/filters.js';
import { parseRecurrence, nextOccurrence } from '../../src/recur.js';
import { addTask, addProject, addLabel, state } from '../../src/store.js';
import { ymd, parseYmd } from '../../src/util.js';

const PIECES = ['#', '##', '@', '/', '//', '{', '}', '(', ')', '&', '|', '!', ',', '"', 'p1', 'p4', 'p9', 'every', 'other', 'every 0 days',
  'every 999 months', 'tomorrow', 'yesterday', 'next', 'friday', 'feb 30', 'feb 29', '13/45', '2026-13-01', '00:00', '25:61', '9-10am', 'for',
  '90m', '-5h', '1e9m', 'at', 'noon', 'midnight', 'eod', 'today', 'overdue', 'no date', 'due before:', 'duration >', '🙂', '📚', '\u0000',
  '‮', '\n', '\t', '<script>', '__proto__', 'constructor', 'Work', 'deep', ' ', '   ', 'x'.repeat(300)];
let seed = 20261112;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const junk = () => Array.from({ length: 1 + Math.floor(rand() * 9) }, () => PIECES[Math.floor(rand() * PIECES.length)]).join(rand() < 0.7 ? ' ' : '');
const realDate = (s) => typeof s === 'string' && ymd(parseYmd(s)) === s;

before(() => { freshState(); addProject({ name: 'Work' }); addLabel('deep'); addTask({ content: 'a', labels: ['deep'], due: { date: '2026-11-12' } }); addTask({ content: 'b', priority: 1 }); });
after(freshState);

// #region adversarial
test('quick add never throws, and what it returns is a task', () => {
  for (let i = 0; i < 3000; i++) {
    const input = junk();
    let t;
    assert.doesNotThrow(() => { t = parseQuickAdd(input); }, `input: ${JSON.stringify(input)}`);
    assert.equal(typeof t.content, 'string');
    assert.ok([1, 2, 3, 4].includes(t.priority), `priority ${t.priority} for ${JSON.stringify(input)}`);
    if (t.due?.date) assert.ok(realDate(t.due.date), `due ${t.due.date} for ${JSON.stringify(input)}`);
    if (t.deadline) assert.ok(realDate(t.deadline), `deadline ${t.deadline} for ${JSON.stringify(input)}`);
    if (t.duration != null) assert.ok(t.duration > 0 && Number.isFinite(t.duration), `duration ${t.duration} for ${JSON.stringify(input)}`);
  }
});
// #endregion

test('a filter either compiles to something that answers true or false, or is refused with a reason', () => {
  for (let i = 0; i < 3000; i++) {
    const q = junk();
    let fn;
    try { fn = compileFilter(q); } catch (e) { assert.ok(e instanceof Error && e.message, `refused without a reason: ${JSON.stringify(q)}`); continue; }
    for (const t of state.tasks) assert.equal(typeof fn(t), 'boolean', `filter ${JSON.stringify(q)}`);
  }
});

test('the recurrence parser never throws, and a rule always has a next date that is a real one', () => {
  for (let i = 0; i < 3000; i++) {
    const s = 'every ' + junk();
    const rule = parseRecurrence(s);
    if (!rule) continue;
    const next = nextOccurrence({ recurring: s }, '2026-11-12');
    if (next !== null) assert.ok(realDate(next) && next > '2026-11-12', `${JSON.stringify(s)} → ${next}`);
  }
});
