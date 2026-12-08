/* ---------------------------------------------------------------
   Incoming: work found in Canvas and email, waiting for a yes (src/incoming.js, canvas.js) · unit, white-box

   Written from the code. The queue never offers the same thing twice
   (a key per item), remembers a skip until it is restored, makes a task
   linked back to its source with the source's label when accepted, and
   carries its own inverse for Undo. Canvas's calendar feed is parsed
   from an .ics written the way Canvas writes one: folded lines, escaped
   commas, the course in brackets, and 11:59 PM meaning "that day".
   --------------------------------------------------------------- */
import '../setup.mjs';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshState } from '../helpers.mjs';
import { addIncoming, acceptIncoming, skipIncoming, restoreIncoming, unskipIncoming, dropIncoming, bareSkips, forgetBareSkips } from '../../src/incoming.js';
import { parseFeed } from '../../src/canvas.js';
import { state, addLabel } from '../../src/store.js';

const lab = { key: 'canvas:101', source: 'canvas', title: 'Lab report 4', course: 'BIO 101', due: '2026-11-16', link: 'https://school.instructure.com/courses/1/assignments/101', description: 'Write up the enzyme lab.' };
const essay = { key: 'canvas:102', source: 'canvas', title: 'Essay draft', course: 'ENG 200', due: '2026-11-18', time: '17:00' };
const mail = { key: 'gmail:m77:Reply to the treasurer', source: 'gmail', title: 'Reply to the treasurer', from: 'Club treasurer', subject: 'Dues', link: 'https://mail.google.com/mail/u/0/#all/m77' };
const ids = () => state.incoming.items.map((x) => x.id);

beforeEach(() => freshState());

// #region white-box
test('the same assignment is offered once: a second find refreshes it instead', () => {
  assert.equal(addIncoming([lab, essay]), 2);
  assert.equal(addIncoming([{ ...lab, due: '2026-11-17' }, { key: 'canvas:9' }]), 0, 'nothing new, and an item with no title is ignored');
  assert.equal(state.incoming.items.length, 2);
  assert.equal(state.incoming.items[0].due, '2026-11-17', 'the moved due date is taken');
  addIncoming([{ ...lab, description: undefined }]);
  assert.equal(state.incoming.items[0].description, 'Write up the enzyme lab.', 'a lookup that didn\'t happen this time doesn\'t wipe the one that did');
});

test('accepting an assignment makes a task in a project for its course, labelled @canvas and linked back', () => {
  addIncoming([lab, essay]);
  const { made, projects } = acceptIncoming();
  assert.equal(made.length, 2);
  assert.equal(projects.length, 2, 'a project for each course');
  const t = made[0];
  assert.equal(t.content, 'Lab report 4');
  assert.deepEqual(t.due, { date: '2026-11-16' });
  assert.deepEqual(made[1].due, { date: '2026-11-18', time: '17:00' });
  assert.deepEqual(t.labels, ['canvas']);
  assert.deepEqual(t.canvas, { key: 'canvas:101', due: '2026-11-16', closed: false, link: lab.link });
  assert.equal(t.description, 'Write up the enzyme lab.', 'the assignment\'s own text, never the link');
  assert.equal(state.projects.find((p) => p.id === t.projectId).name, 'BIO 101');
  assert.equal(state.incoming.items.length, 0);
  assert.equal(addIncoming([lab]), 0, 'an accepted assignment isn\'t offered again');
});
// #endregion

test('an email\'s task says where it came from, carries @email, and counts as Assist\'s own', () => {
  addLabel('Email', 'sky');
  addIncoming([mail]);
  const [t] = acceptIncoming().made;
  assert.deepEqual(t.labels, ['Email'], 'a label the user already has, in any case, is reused');
  assert.equal(t.description, 'From Club treasurer: “Dues”');
  assert.deepEqual(t.gmail, { key: mail.key, link: mail.link });
  assert.equal(t.aiMeta.generated, true);
  assert.equal(state.labels.filter((l) => l.name.toLowerCase() === 'email').length, 1);
});

test('a course that matches a project by name goes there, ignoring case and a leading #', () => {
  const p = state.projects[0];
  addIncoming([{ ...lab, course: '#inbox' }]);
  assert.equal(acceptIncoming().made[0].projectId, p.id);
});

test('undoing an accept takes the tasks back, removes an empty course project, and queues the items again', () => {
  addIncoming([lab, essay]);
  const res = acceptIncoming([ids()[0]]);
  assert.equal(state.incoming.items.length, 1, 'only the one picked');
  restoreIncoming(res.picked, res);
  assert.equal(state.tasks.length, 0);
  assert.ok(!state.projects.some((p) => p.name === 'BIO 101'), 'the project it made has gone with it');
  assert.deepEqual(state.incoming.items.map((x) => x.key).sort(), ['canvas:101', 'canvas:102']);
});

test('a skip is remembered: the item never comes back until it is restored from the Skipped list', () => {
  addIncoming([lab, essay, mail]);
  const skipped = skipIncoming([ids()[0], ids()[2]]);
  assert.equal(skipped.length, 2);
  assert.deepEqual(state.incoming.skipped.sort(), [lab.key, mail.key].sort());
  assert.equal(addIncoming([lab]), 0, 'Canvas finding it again changes nothing');
  unskipIncoming([lab.key]);
  assert.deepEqual(state.incoming.items.map((x) => x.key).sort(), [essay.key, lab.key].sort());
  assert.ok(!state.incoming.items.some((x) => 'skippedAt' in x), 'it comes back as it was offered');
  assert.deepEqual(state.incoming.skipped, [mail.key]);
});

test('skips old enough to have lost their details can only be looked for again; an email\'s id leaves the seen list', () => {
  state.incoming.skipped = ['canvas:5', 'gmail:m9:Pay dues', 'canvas:101'];
  state.incoming.skippedItems = [{ ...lab, skippedAt: 1 }];
  state.incoming.seen = ['m9', 'm10'];
  assert.deepEqual(bareSkips(), ['canvas:5', 'gmail:m9:Pay dues']);
  assert.equal(forgetBareSkips(), 2);
  assert.deepEqual(state.incoming.skipped, ['canvas:101'], 'the detailed skip stays');
  assert.deepEqual(state.incoming.seen, ['m10'], 'so the email is read again on the next check');
  assert.equal(forgetBareSkips(), 0);
});

test('disconnecting a source drops what it queued and its skipped details, and nothing of the other', () => {
  addIncoming([lab, mail]);
  skipIncoming([ids()[0]]);
  dropIncoming('canvas');
  assert.deepEqual(state.incoming.items.map((x) => x.source), ['gmail']);
  assert.equal(state.incoming.skippedItems.length, 0);
  assert.deepEqual(acceptIncoming(['nope']), { picked: [], made: [], projects: [] });
  assert.deepEqual(skipIncoming(['nope']), []);
});

test('Canvas\'s calendar feed: only assignments, the course from the brackets, a folded description, 11:59 PM as a date', () => {
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0',
    'BEGIN:VEVENT', 'UID:event-assignment-4411', 'DTSTART:20261117T075900Z', 'SUMMARY:Problem set 6 [MATH 221]',
    'URL:https://school.instructure.com/courses/7/assignments/4411',
    // a folded line starts with one space that isn't part of the text (RFC 5545), so the word break needs a second
    'DESCRIPTION:Exercises 1\\, 4 and 9.\\nShow your', '  working.', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:event-assignment-4412', 'DTSTART;VALUE=DATE:20261120', 'SUMMARY:Reading quiz', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:event-assignment-4413', 'DTSTART:20261119T143000', 'SUMMARY:Lab check-in [CHEM 110]', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:event-calendar-event-88', 'DTSTART:20261118T160000Z', 'SUMMARY:Lecture', 'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const items = parseFeed(ics);
  assert.deepEqual(items.map((x) => x.key), ['canvas:4411', 'canvas:4412', 'canvas:4413'], 'the lecture is not an assignment');
  const [ps, quiz, lab2] = items;
  assert.deepEqual([ps.title, ps.course, ps.due, ps.time], ['Problem set 6', 'MATH 221', '2026-11-16', null], '07:59 UTC is 11:59 PM the day before in Los Angeles: a date only');
  assert.equal(ps.description, 'Exercises 1, 4 and 9.\nShow your working.');
  assert.equal(ps.link, 'https://school.instructure.com/courses/7/assignments/4411');
  assert.deepEqual([quiz.course, quiz.due, quiz.time], ['Canvas', '2026-11-20', null]);
  assert.deepEqual([lab2.due, lab2.time], ['2026-11-19', '14:30'], 'a floating time is taken as written');
  assert.deepEqual(parseFeed('not a calendar'), []);
});
