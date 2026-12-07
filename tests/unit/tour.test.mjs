/* The Assist tour (src/ui/tour.js) · unit, white-box. A step counts only once it has run, a setup that planned the week
   has already done /timeblock, and Try it writes in words taken from the user's own tasks: the nearest dated one to
   move, the biggest one to break down. The clock is pinned to Thursday 12 November 2026. */
import '../setup.mjs';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshState } from '../helpers.mjs';
import { state, addTask } from '../../src/store.js';
import { STEPS, startTour, tourDid, tourOn, nextStep, primeFor, restartTour } from '../../src/ui/tour.js';

beforeEach(() => freshState());

test('a setup that planned the week starts with that step ticked; one that didn’t starts from nothing', () => {
  startTour({ planned: true });
  assert.deepEqual(state.settings.tour.done, ['timeblock']);
  assert.equal(nextStep(), 'ask');
  freshState();
  startTour();
  assert.deepEqual(state.settings.tour.done, []);
});

test('starting again when a tour is under way leaves it where it is', () => {
  startTour();
  tourDid('brief');
  startTour({ planned: true });
  assert.deepEqual(state.settings.tour.done, ['brief']);
  restartTour();
  assert.deepEqual(state.settings.tour.done, [], 'Settings → Show it again starts over');
});

test('each step ticks once, unknown ones and a hidden tour tick nothing, and the last one ends it', () => {
  assert.equal(tourDid('ask'), false, 'no tour, nothing to tick');
  startTour();
  assert.equal(tourDid('ask'), true);
  assert.equal(tourDid('ask'), false);
  assert.equal(tourDid('extract'), false, '/extract is not one of the six');
  for (const s of STEPS) tourDid(s.id);
  assert.equal(state.settings.tour.done.length, STEPS.length);
  assert.equal(tourOn(), false, 'finished: gone from the sidebar');
  restartTour();
  state.settings.tour.hidden = true;
  assert.equal(tourDid('ask'), false);
  assert.equal(tourOn(), false);
});

test('“change things in your own words” starts from their nearest dated task', () => {
  assert.equal(primeFor('ask').text, 'Remind me to call the dentist tomorrow at 10am', 'no tasks yet');
  addTask({ content: 'Read chapter 4' });
  assert.equal(primeFor('ask').text, 'Make “Read chapter 4” due tomorrow at 10am', 'tasks, none dated');
  addTask({ content: 'Lab report', due: { date: '2026-11-17' } });
  addTask({ content: 'Essay draft', due: { date: '2026-11-13' } });
  assert.equal(primeFor('ask').text, 'Move “Essay draft” to Saturday');
  addTask({ content: 'Call the bank', due: { date: '2026-11-12' } });
  assert.equal(primeFor('ask').text, 'Move “Call the bank” to tomorrow', 'today’s moves to tomorrow');
});

test('“break a big task into steps” picks the biggest task that isn’t already in steps', () => {
  const big = addTask({ content: 'Write the thesis chapter', duration: 600 });
  addTask({ content: 'Outline', parentId: big.id });
  addTask({ content: 'Study for the bio test', duration: 180 });
  addTask({ content: 'Email Ms Rivera' });
  const p = primeFor('breakdown');
  assert.equal(p.cmd, '/breakdown');
  assert.equal(p.text, 'Study for the bio test');
});

test('teaching it starts a sentence for them to finish, and the commands carry their own name', () => {
  assert.equal(primeFor('remember').text, 'Remember that I ');
  assert.equal(primeFor('remember').cmd, undefined, 'said in their own words, not a command');
  for (const id of ['timeblock', 'review', 'brief']) assert.equal(primeFor(id).cmd, `/${id}`);
});
