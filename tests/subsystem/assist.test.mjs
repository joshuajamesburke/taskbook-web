/* ---------------------------------------------------------------
   Assist, from a request to tasks · subsystem

   Every module of the assistant working together, with only the model
   faked at the network edge: chat.js builds the prompt from the task
   list and memory.js's notes, llm.js sends it to Claude and reads the
   answer, chat.js sanitises the actions, applyActions writes them to
   the store in one undoable step, and the next turn sees the result.
   --------------------------------------------------------------- */
import '../setup.mjs';
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshState } from '../helpers.mjs';
import { fakeModel } from '../model.mjs';
import { askAssistant, applyActions, summarize } from '../../src/ai/chat.js';
import { applyMemory } from '../../src/ai/memory.js';
import { llmStatus } from '../../src/ai/llm.js';
import { state, undo, projectNamed } from '../../src/store.js';

let model;
beforeEach(() => { freshState(); model = fakeModel(); });
afterEach(() => { model.restore(); freshState(); });

// #region subsystem
test('a request becomes a project and tasks, and the next request adds to that project', async () => {
  model.reply({
    reply: 'Set up your School project.',
    actions: [
      { type: 'project', name: 'School' },
      { type: 'add', content: 'Study for the bio test', project: '#School', due: '2026-11-17', duration: 180 },
      { type: 'add', content: 'Write the history essay', project: 'School', due: '2026-11-20', priority: 2 },
    ],
  });
  const first = await askAssistant([], 'Make a project for school with studying for bio and my history essay');
  const done = applyActions(first.actions);
  assert.equal(summarize(done), 'added 2, created 1 project');
  const school = projectNamed('School');
  assert.equal(state.tasks.filter((t) => t.projectId === school.id).length, 2);

  // the second request is sent the task list, and adding "to school project" lands in the same project
  model.reply({ reply: 'Added.', actions: [{ type: 'add', content: 'Read chapter 4', project: 'school project' }] });
  const second = await askAssistant([{ role: 'user', text: 'Make a project for school…' }], 'add read chapter 4 to my school project');
  assert.match(model.lastPrompt(), /Study for the bio test \| #School/);
  applyActions(second.actions);
  assert.equal(state.projects.filter((p) => /school/i.test(p.name)).length, 1, 'no second School');
  assert.equal(state.tasks.filter((t) => t.projectId === school.id).length, 3);
});
// #endregion

test('the whole change undoes in one step', async () => {
  model.reply({ reply: 'Done.', actions: [{ type: 'add', content: 'A' }, { type: 'add', content: 'B' }] });
  applyActions((await askAssistant([], 'add A and B')).actions);
  assert.equal(state.tasks.length, 2);
  undo();
  assert.equal(state.tasks.length, 0);
});

test('what Assist is told to remember rides at the top of every later prompt', async () => {
  model.reply({ reply: 'Noted.', actions: [], remember: [{ text: 'Studies in the evenings, never before 4 PM.', because: 'told' }] });
  const r = await askAssistant([], 'remember I only study in the evenings');
  applyMemory(r.memory);
  assert.equal(state.memory.notes.length, 1);
  model.reply({ reply: 'ok', actions: [] });
  await askAssistant([], 'plan my week');
  assert.ok(model.lastPrompt().startsWith('About this user'), 'the notes come first');
  assert.match(model.lastPrompt(), /Studies in the evenings/);
});

test('when it would have to guess, it asks instead of acting', async () => {
  model.reply({ reply: 'A quick question first.', questions: [{ header: 'Date', question: 'When is the test?', options: [{ label: 'Tuesday' }, { label: 'Friday' }] }],
    actions: [{ type: 'add', content: 'Made on a guess' }] });
  const r = await askAssistant([], 'plan studying for my test');
  assert.equal(r.questions.length, 1);
  assert.deepEqual(r.actions, [], 'nothing is made until the answers are in');
});

test('a failed model call changes nothing and says why', async () => {
  model.reply(new Response('overloaded', { status: 529 }));
  await assert.rejects(askAssistant([], 'add milk'), /529/);
  assert.match(llmStatus.lastError, /529/);
  assert.equal(state.tasks.length, 0);
});

test('the key goes in a header, and only to Anthropic', async () => {
  model.reply({ reply: 'ok', actions: [] });
  await askAssistant([], 'hello');
  assert.equal(model.requests.at(0).headers['x-api-key'], 'test-key-not-real');
  assert.doesNotMatch(JSON.stringify(model.requests.at(0).body), /test-key-not-real/);
});
