/* Finding a project by the name a person or the model wrote (src/store.js projectNamed) · unit, regression.
   Assist matched names exactly, so "#School" made a second School every time; these are the names that did it. */
import '../setup.mjs';
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshState } from '../helpers.mjs';
import { projectNamed, addProject, inbox } from '../../src/store.js';

// #region unit
let school, bio, q3;
beforeEach(() => {
  freshState();
  school = addProject({ name: '📚 School' });
  bio = addProject({ name: 'Biology ' });
  const work = addProject({ name: 'Work' });
  q3 = addProject({ name: 'Q3 Report', parentId: work.id });
  addProject({ name: 'Old', archived: true });
});
afterEach(freshState);

test('case, a leading #, spacing, punctuation and emoji don\'t count', () => {
  for (const n of ['#School', 'school', 'SCHOOL', '  school ', 'School!']) assert.equal(projectNamed(n), school, n);
  assert.equal(projectNamed('biology'), bio);
});
// #endregion
test('"Biology project" is Biology, and "Work / Q3 Report" is the sub-project', () => {
  assert.equal(projectNamed('Biology project'), bio);
  assert.equal(projectNamed('Work / Q3 Report'), q3);
  assert.equal(projectNamed('Work > Q3 Report'), q3);
});
test('"Inbox" is the inbox', () => assert.equal(projectNamed('inbox'), inbox()));
test('an archived project is not found, and a new name finds nothing', () => {
  assert.equal(projectNamed('Old'), null);
  assert.equal(projectNamed('Spanish trip'), null);
  assert.equal(projectNamed(''), null);
});
