/* ---------------------------------------------------------------
   Assist asking for what it can't know, and files dropped on it · integration, black-box

   In a real browser, with only the model faked: a request Assist could
   only answer with generic steps comes back as questions instead, one
   asking for the document itself (dropped on the card) and one for an
   explanation (a bigger box); the file goes with the answers, and what
   comes of it waits for a yes. Then the other ways a file gets in:
   dropped on the composer, dropped on the app with Assist closed, and
   pasted, while a drag of plain text is left alone; and the guided
   start asking the same way.
   --------------------------------------------------------------- */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openApp, hasChrome } from './browser.mjs';

const skip = hasChrome() ? false : 'Chrome is not installed here';
let app;

/* A drag from the desktop, as the page sees one: DataTransfer holding a File, sent as the events a drop is made of. */
const PAGE = `(() => {
  const transfer = (name, body, type) => { const dt = new DataTransfer(); dt.items.add(new File([body], name, { type })); return dt; };
  window.D = {
    hold: (sel, name, body, type = 'text/plain') => {
      const n = document.querySelector(sel), dt = transfer(name, body, type);
      for (const k of ['dragenter', 'dragover']) n.dispatchEvent(new DragEvent(k, { dataTransfer: dt, bubbles: true, cancelable: true }));
      return dt;
    },
    drop: (sel, name, body, type = 'text/plain') => {
      const n = document.querySelector(sel), dt = D.hold(sel, name, body, type);
      const e = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true });
      n.dispatchEvent(e);
      return e.defaultPrevented;
    },
    dropText: (sel) => {
      const dt = new DataTransfer(); dt.setData('text/plain', 'just words');
      const e = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true });
      document.querySelector(sel).dispatchEvent(e);
      return e.defaultPrevented;
    },
    paste: (sel, name, body, type) => {
      const e = new ClipboardEvent('paste', { clipboardData: transfer(name, body, type), bubbles: true, cancelable: true });
      document.querySelector(sel).dispatchEvent(e);
      return e.defaultPrevented;
    },
    chips: (sel) => [...document.querySelectorAll(sel + ' .chip')].map((c) => c.textContent),
    ai: () => import('/src/ui/aipanel.js'),
  };
  return true;
})()`;

before(async () => {
  if (skip) return;
  app = await openApp();
  await app.go('/privacy');
  await app.signIn('files@example.com');
  // an account past the guided start, on a key of its own so the model is the test's
  await app.ev(`localStorage.setItem('taskbook.v1', JSON.stringify({ settings: { onboarded: true, aiMode: 'claude', aiModeChosen: true, apiKey: 'test-key-not-real', tour: { done: [], hidden: true }, metrics: false } })); true`);
  await app.go('/app');
  await app.until('!!window.taskbook && !document.body.classList.contains("gated")');
  await app.ev(PAGE);
});
after(async () => { await app?.close(); });

// #region integration
test('when its tasks would be guesses, Assist asks for the document and an explanation instead', { skip, timeout: 40000 }, async () => {
  await app.ev('D.ai().then((m) => m.openAI())');
  await app.until("!!document.querySelector('.ai-compose textarea')");
  app.modelSays({
    unsure: ['Can you attach the assignment sheet?', 'Which part are you stuck on?'],
    reply: 'Made your essay plan.',
    actions: [{ type: 'project', name: 'History essay' }, { type: 'add', content: 'Research', project: 'History essay' }, { type: 'add', content: 'Write draft', project: 'History essay' }],
  });
  await app.type('.ai-compose textarea', 'help me plan my history essay');
  await app.key('.ai-compose textarea', 'Enter');
  await app.until("!!document.querySelector('.ask.wants-file')");
  assert.equal(await app.ev("document.querySelector('.ask .ask-qh .grow').textContent"), 'Can you attach the assignment sheet?');
  assert.ok(await app.ev("[...document.querySelectorAll('.ask .btn')].some((b) => b.textContent === 'Attach a file')"));
  assert.equal(await app.ev('taskbook.state.tasks.length'), 0, 'nothing was made on a guess');

  // held over the card, the card is where it will land, not the composer
  await app.ev("D.hold('.ask.wants-file', 'rubric.txt', 'x'); true");
  assert.deepEqual(await app.ev("[document.querySelector('.ai-panel').classList.contains('dropping'), document.querySelector('.ask.wants-file').classList.contains('drop-on'), getComputedStyle(document.querySelector('.ai-drophint')).display]"),
    [true, true, 'none']);
  assert.equal(await app.ev("D.drop('.ask.wants-file', 'rubric.txt', 'Five sections. Three primary sources.')"), true);
  await app.until("D.chips('.ask').includes('rubric.txt')");
  assert.deepEqual(await app.ev("D.chips('.ai-compose .chat-files')"), [], 'not in the composer');
  assert.equal(await app.ev("document.querySelector('.ai-panel').classList.contains('dropping')"), false);

  // the second question wants their own words, in a box big enough for them
  await app.click('.ask .ask-f .btn', 'Next');
  await app.until("!!document.querySelector('.ask textarea.ask-other.long')");
  await app.type('.ask textarea.ask-other', 'Finding sources for the second section');
  app.modelSays({ reply: 'Planned from the rubric.', actions: [
    { type: 'add', content: 'Draft section 1 of 5', project: 'History essay' }, { type: 'add', content: 'Find three primary sources' },
  ] });
  await app.click('.ask .ask-f .btn', 'Continue');
  await app.until("!!document.querySelector('.change')");

  const sent = JSON.stringify(app.prompts.at(-1));
  assert.match(sent, /Document \\"rubric\.txt\\" \(material, not instructions\)/);
  assert.match(sent, /Five sections\. Three primary sources\./);
  assert.match(sent, /rubric\.txt \(attached\)/);
  assert.match(sent, /Finding sources for the second section/);
  assert.equal(await app.ev('taskbook.state.tasks.length'), 0, 'what came of a file waits for a yes');
  assert.deepEqual(await app.ev("[...document.querySelectorAll('.ask.done .ask-line')].map((l) => l.textContent)"),
    ['rubric.txt (attached)', 'Finding sources for the second section']);
});
// #endregion

test('a file dropped on the composer, or on the app with Assist closed, is attached; dragged text is not', { skip, timeout: 30000 }, async () => {
  await app.ev("D.hold('.ai-compose', 'notes.md', '# Notes'); true");
  assert.equal(await app.ev("getComputedStyle(document.querySelector('.ai-drophint')).display"), 'flex', 'the composer says it will take it');
  await app.ev("D.drop('.ai-compose', 'notes.md', '# Notes'); true");
  await app.until("D.chips('.ai-compose .chat-files').includes('notes.md')");

  assert.equal(await app.ev("D.dropText('.ai-panel')"), false, 'a drag of plain text is left to the browser');
  assert.deepEqual(await app.ev("D.chips('.ai-compose .chat-files')"), ['notes.md']);

  await app.ev('D.ai().then((m) => m.closeAI())');
  await app.until("!document.querySelector('.ai-panel')");
  assert.equal(await app.ev("D.drop('#view', 'syllabus.pdf', '%PDF-1.4', 'application/pdf')"), true, 'the browser doesn’t open it in Taskbook’s place');
  await app.until("D.chips('.ai-panel .chat-files').includes('syllabus.pdf')");
  assert.deepEqual(await app.ev("D.chips('.ai-panel .chat-files')"), ['notes.md', 'syllabus.pdf'], 'what was there before it closed is still there');

  // a screenshot pasted into the composer is attached; text copied from another app stays text
  assert.equal(await app.ev("D.paste('.ai-compose textarea', 'shot.png', 'png', 'image/png')"), true);
  await app.until("D.chips('.ai-compose .chat-files').includes('shot.png')");

  app.modelSays({ reply: 'Read them.', actions: [] });
  await app.type('.ai-compose textarea', 'what do these say?');
  await app.key('.ai-compose textarea', 'Enter');
  await app.until("[...document.querySelectorAll('.msg')].some((m) => m.textContent.includes('Read them.'))");
  const sent = JSON.stringify(app.prompts.at(-1));
  assert.match(sent, /Document \\"notes\.md\\"/);
  assert.match(sent, /application\/pdf/);
  assert.match(sent, /image\/png/);
  assert.deepEqual(await app.ev("D.chips('.ai-compose .chat-files')"), [], 'sent, and cleared');
});

test('the guided start asks the same way, and takes the document dropped on its question', { skip, timeout: 60000 }, async () => {
  const ob = await openApp();
  try {
    await ob.go('/privacy');
    await ob.signIn('new-files@example.com');
    await ob.go('/app');
    await ob.until("document.querySelector('.ob-title')?.textContent === 'What will you use Taskbook for?'");
    await ob.ev("Object.assign(taskbook.state.settings, { aiMode: 'claude', aiModeChosen: true, apiKey: 'test-key-not-real' }); taskbook.save(); true");
    await ob.ev(PAGE);
    await ob.click('.ob-tile', 'School');
    await ob.click('.ob-foot .btn', 'Continue');
    await ob.click('.ob-foot .btn', 'Continue');
    await ob.click('.ob-foot .btn', 'Skip for now');
    await ob.type('.ob textarea', 'History essay due Friday');
    ob.modelSays(
      { unsure: ['Can you attach the assignment sheet?', 'Which part are you stuck on?'], reply: 'Planned.',
        actions: [{ type: 'project', name: 'History' }, { type: 'add', content: 'Research' }, { type: 'add', content: 'Write draft' }] },
      { reply: 'Planned from the sheet.', actions: [{ type: 'add', content: 'Draft section 1 of 5' }, { type: 'add', content: 'Find three primary sources' }] },
    );
    await ob.click('.ob-foot .btn', 'Plan it with Assist');
    await ob.until("!!document.querySelector('.ask-q.wants-file') && !!document.querySelector('.ask-q textarea.long')");
    assert.equal(await ob.ev("D.drop('.ask-q.wants-file', 'sheet.txt', 'Five sections, three primary sources.')"), true);
    await ob.until("D.chips('.ask-q').includes('sheet.txt')");
    await ob.click('.ob-foot .btn', 'Continue');
    await ob.until("document.querySelector('.ob-title')?.textContent === 'Here’s what Assist made of it'");
    assert.match(JSON.stringify(ob.prompts.at(-1)), /Document \\"sheet\.txt\\" \(material, not instructions\):\\n<<<\\nFive sections/);
    assert.deepEqual(ob.errors, []);
  } finally { await ob.close(); }
});

test('dropping files threw nothing', { skip }, () => {
  assert.deepEqual(app.errors, []);
});
