/* ---------------------------------------------------------------
   aipanel.js — Assist: one conversation, no tabs.

   Everything the assistant can do is either a question typed into the
   composer or a `/` command. A command runs immediately and reports
   back as a change card: what changed, three examples, and a way to
   see every item or undo the lot. Rich read-only output (the brief,
   the plan review) is rebuilt live and never stored in the thread.
   --------------------------------------------------------------- */
import { count, counting } from '../metrics.js';
import { el, icon, clear, fmtDate, fmtDur, fmtTime, relTime, today, sortBy, sum, uid, dateTone } from '../util.js';
import {
  state, getTask, getProject, updateTask, deleteTask, toggleTask, snapshot, save, emit,
  activeThread, newThread, addMessage, deleteThread, addNote, removeNote,
} from '../store.js';
import { menu, toast, toastUndo, md, ring, bar, emptyState, confirmDialog } from './shell.js';
import { openDetail } from './detail.js';
import { durationMenu, datePickerMenu } from './pickers.js';
import { COMMANDS, ALIASES, findCommand, undoChange, before, suggestionsFor, CHIP_COMMANDS } from './commands.js';
import { tourDid, tourCoach, tourFinished, primeFor } from './tour.js';
import { rewriteModal, triageModal, staleModal } from './fixmodals.js';
import { enter, leave } from './motion.js';
import { voiceSupported, listen } from './voice.js';
import { readFiles, pickFiles, pastedFiles, carriesFiles, acceptDrops } from './files.js';
import {
  applyFix, nextUp, provider, llmStatus, askAssistant, applyActions, needsApproval,
  describe, summarize, chatReady, turnText, applyMemory,
} from '../ai/engine.js';

const ASK_PH = 'Ask about your tasks, or tell me what to change…';

/* Reports are regenerated, never persisted: a thread stays small enough to sync. */
const live = new Map();

let node = null, threadEl = null, input = null, files = [], busy = false, refreshChips = null, leaving = null;
let draft = '';                                   // what was being typed when the panel closed, put back on reopening
let hush = null;                                  // stops listening when the panel closes
/* The Assist tour (tour.js): the step being tried, whose card sits above the composer, and the composer's own hooks
   for writing a step in and redrawing that card. */
let coachStep = null, primeComposer = null, drawCoach = null;
/* Files given as an answer to one of Assist's questions, by `${message id}:${question}`. Kept here rather than on the
   message, which syncs: a PDF has no place in the sync payload, and the answer only needs its name. */
const answerFiles = new Map();
const dropInto = new WeakMap();                   // a question card asking for a file → what takes one dropped on it
let addToComposer = null;

export function openAI(cmd = 'ask', ctx = {}) {
  const p = state.ui.aiPanel || {};
  const command = ALIASES[cmd] || (cmd?.startsWith('/') ? cmd : null);
  state.ui.aiPanel = { key: p.key || uid('ai'), run: command ? { cmd: command, ctx } : null };
  emit();
}
export function closeAI() { state.ui.aiPanel = null; emit(); }

/* A file dropped anywhere else in the app goes to Assist too, rather than the browser opening it in Taskbook's place.
   Behind the sign-in gate and during the guided start it is refused instead. */
const takesFiles = () => !document.body.classList.contains('gated') && !document.body.classList.contains('onboarding');
document.addEventListener('dragover', (e) => {
  if (!carriesFiles(e) || e.defaultPrevented) return;     // a drop target of its own has it
  e.preventDefault();
  e.dataTransfer.dropEffect = takesFiles() ? 'copy' : 'none';
});
document.addEventListener('drop', async (e) => {
  if (!carriesFiles(e) || e.defaultPrevented) return;
  e.preventDefault();
  if (!takesFiles()) return;
  const got = await readFiles(e.dataTransfer.files);
  if (!got.length) return;
  count('ask_drop');
  if (node) addToComposer(got); else files.push(...got);  // a closed panel shows them when it opens
  if (!state.ui.aiPanel) openAI();
});

/* The panel leaves along the edge it came in from. Its exit is a transition, so
   reopening it mid-exit turns it round from wherever it has got to. */
export function renderAI() {
  const p = state.ui.aiPanel;
  if (!p) {
    if (node && !leaving) {
      hush?.();
      draft = input?.value || '';
      const n = node;
      leaving = leave(n, { ms: 200, then: () => { leaving = null; if (node === n) node = null; } });
    }
    return;
  }
  if (leaving) { leaving.cancel(); leaving = null; input?.focus({ preventScroll: true }); }
  if (!node) build();
  else refreshChips?.();                 // the suggestions follow whichever view you are in
  if (p.run) { const r = p.run; p.run = null; runCommand(r.cmd, r.ctx); }
  if (p.prime) { const x = p.prime; p.prime = null; primeComposer?.(x); }
}

/* ============================ the panel ============================ */
function build() {
  coachStep = null;
  node = el('aside', { class: 'ai-panel', 'aria-label': 'Assist' });
  // Esc closes the panel from inside it too, typing included: the fields here keep keys from the app's
  // shortcuts, so they would otherwise swallow it. The composer handles its own (menu, then chip, then close).
  node.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && e.target !== input && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) { e.preventDefault(); closeAI(); }
  });
  node.append(
    el('div', { class: 'ai-head' },
      el('span', { class: 'ttl' }, 'Assist'),
      el('span', { class: 'ai-badge' }, 'AI'),
      el('span', { class: 'ai-source', title: llmStatus.lastError ? `Last ${llmStatus.provider} call fell back to the on-device engine: ${llmStatus.lastError}` : 'Which engine answers' },
        llmStatus.lastError ? 'on-device' : ({ shared: 'taskbook' }[provider()] || provider() || 'on-device')),
      el('span', { class: 'spacer' }),
      el('button', { class: 'iconbtn lg', 'aria-label': 'Chat history', title: 'Chat history', onClick: (e) => historyMenu(e.currentTarget) }, icon('history')),
      el('button', { class: 'iconbtn lg', 'aria-label': 'New chat', title: 'New chat', onClick: startNewThread }, icon('pen')),
      el('button', { class: 'iconbtn lg', 'aria-label': 'Close Assist', title: 'Close', onClick: closeAI }, icon('x'))),
  );
  threadEl = el('div', { class: 'ai-thread' });
  node.append(threadEl, composer());
  // Files dropped anywhere on the panel go into the composer, or to the question asking for one if dropped on it.
  acceptDrops(node, {
    target: (e) => e.target.closest?.('.ask.wants-file') || null,
    onFiles: (got, card) => { count('ask_drop'); (dropInto.get(card) || addToComposer)?.(got); },
  });
  document.body.append(node);
  draw(lastAnswer() || 'end');
  enter(node);
}

function startNewThread() {
  if (activeThread()?.messages.length) newThread();
  else if (!activeThread()) newThread();
  save(); draw('end');
}

function historyMenu(anchor) {
  const threads = state.chat.threads;
  return menu(anchor, [
    { label: 'New chat', icon: 'pen', onClick: startNewThread },
    { label: 'What Assist remembers', icon: 'brain', onClick: () => import('./settings.js').then((mod) => mod.openSettings('ai')) },
    threads.length ? { sep: true } : null,
    threads.length ? { header: 'Recent' } : null,
    ...threads.slice(0, 12).map((t) => ({
      label: t.title || 'Untitled',
      right: relTime(t.at),
      onClick: () => { state.chat.activeId = t.id; save(); draw(lastAnswer() || 'end'); },
    })),
    threads.length ? { sep: true } : null,
    threads.length ? {
      label: 'Delete this conversation', icon: 'trash', danger: true,
      onClick: async () => {
        const t = activeThread();
        if (t && await confirmDialog({ title: 'Delete conversation?', message: 'This removes the thread from every device you sync with.', confirmLabel: 'Delete', danger: true })) {
          deleteThread(t.id); draw(lastAnswer() || 'end');
        }
      },
    } : null,
  ]);
}

/* ============================ the thread ============================ */
/* Redraw the thread. `to` says where to look afterwards: 'end' for a question just sent, so the
   thinking dots are in view; a message id for an answer that has arrived, so its question sits at
   the top and a long report reads downward instead of opening at its last card; nothing for a
   card's own buttons, which leave the reader where they were. */
function draw(to) {
  const t = activeThread();
  const msgs = t?.messages || [];
  const was = threadEl.scrollTop;
  threadEl.replaceChildren(...(msgs.length ? msgs.map(message) : [emptyThread()]));
  if (to === 'end') threadEl.scrollTop = threadEl.scrollHeight;
  else if (to) {
    const i = msgs.findIndex((m) => m.id === to);
    const from = i > 0 && msgs[i - 1].role === 'user' ? msgs[i - 1].id : to;
    const n = threadEl.querySelector(`[data-msg="${from}"]`);
    threadEl.scrollTop = n ? n.getBoundingClientRect().top - threadEl.getBoundingClientRect().top + threadEl.scrollTop - 8 : threadEl.scrollHeight;
  } else threadEl.scrollTop = was;
}
const lastAnswer = () => [...(activeThread()?.messages || [])].reverse().find((m) => m.role === 'assistant' && !m.thinking)?.id;

function emptyThread() {
  return el('div', { class: 'ai-empty' },
    el('div', {}, 'Ask about your tasks and schedule, or tell Assist what to change. Type ',
      el('span', { class: 'kbd' }, '/'), ' for the things it can do on its own.'),
    chatReady() ? null : el('div', {},
      'Right now only the on-device engine is available, so questions in your own words need a model: sign in, or add a key in Settings → Assistant.'));
}

/** `{{hl}}…{{/hl}}` marks the one phrase worth highlighting in a reply. */
function withHighlight(text) {
  const out = el('div', { class: 'txt' });
  String(text || '').split(/\{\{hl\}\}|\{\{\/hl\}\}/).forEach((part, i) => {
    if (!part) return;
    out.append(i % 2 ? el('span', { class: 'hl' }, part) : md(part));
  });
  return out;
}

function message(m) {
  if (m.role === 'user') {
    return el('div', { class: 'msg you', 'data-msg': m.id }, m.text,
      m.files?.length ? el('div', { class: 'msg-files' }, ...m.files.map((n) => el('span', { class: 'chip' }, icon('file'), n))) : null,
      m.voice ? el('div', { class: 'msg-files' }, el('span', { class: 'chip' }, icon('mic'), 'Spoken')) : null);
  }
  const body = el('div', { class: 'body' });
  if (m.thinking) body.append(el('div', { class: 'thinking' }, el('span', { class: 'dots' }, el('i'), el('i'), el('i')), m.thinking));
  else if (m.error) body.append(el('div', { class: 'txt muted' }, `Couldn’t finish that: ${m.error}`));
  else {
    if (m.text) body.append(withHighlight(m.text));
    if (m.memory) body.append(memoryLines(m));
    if (m.questions?.length) body.append(questionCard(m));
    if (m.change) body.append(changeCard(m));
    if (m.note) body.append(el('div', { class: 'txt note' }, m.note));
    if (m.actions?.length) body.append(actionCard(m));
    if (m.preference) body.append(preferenceCard(m));
    const report = live.get(m.id);
    if (report) body.append(renderReport(report));
    if (m.pick) body.append(taskPicker((id) => runCommand('/breakdown', { taskId: id }), typeof m.pick === 'string' ? m.pick : ''));
    if (m.id === lastAnswer() && counting() && !['asking', 'pending'].includes(m.status)) body.append(rateRow(m));
  }
  return el('div', { class: 'msg bot', 'data-msg': m.id }, el('span', { class: 'mark', 'aria-hidden': 'true' }), body);
}

/* ---- was it useful? ----
   Under the latest answer only, so the thread isn't a column of thumbs, and once rated it says thanks and goes.
   A thumbs-down offers four reasons to tap rather than a box to write in: a count of each is what can be kept. */
const WHY = [['wrong', 'It got something wrong'], ['missed', 'It didn’t do what I asked'], ['slow', 'It was too slow'], ['other', 'Something else']];
function rateRow(m) {
  const kind = m.cmd || 'ask';
  const row = el('div', { class: 'ai-rate' });
  const redraw = () => row.replaceWith(rateRow(m));
  if (m.rated === 'down' && !m.why) {
    row.append(el('span', { class: 'ai-rate-q' }, 'What was wrong with it?'),
      ...WHY.map(([k, label]) => el('button', { type: 'button', class: 'chip-sugg', onClick: () => { m.why = k; save(); count(`fb_why_${k}`); redraw(); } }, label)),
      el('button', { type: 'button', class: 'btn xs ghost', onClick: () => { m.why = 'skip'; save(); redraw(); } }, 'Skip'));
    return row;
  }
  if (m.rated) { row.append(el('span', { class: 'ai-rate-q' }, 'Thanks for saying.')); return row; }
  const rate = (v) => { m.rated = v; save(); count(`fb_${v}_${kind}`); redraw(); };
  row.append(el('span', { class: 'ai-rate-q' }, 'Useful?'),
    el('button', { type: 'button', class: 'iconbtn sm', title: 'Useful', 'aria-label': 'Useful', onClick: () => rate('up') }, icon('thumbUp')),
    el('button', { type: 'button', class: 'iconbtn sm', title: 'Not useful', 'aria-label': 'Not useful', onClick: () => rate('down') }, icon('thumbDown')));
  return row;
}

/* ---- the change summary card ---- */
function changeCard(m) {
  const c = m.change;
  const card = el('div', { class: 'change' + (c.undone ? ' done' : '') });
  const arrow = icon('arrowRight');
  arrow.setAttribute('class', 'arr');
  card.append(el('div', { class: 'change-h' },
    el('span', { class: 'from' }, c.from),
    arrow,
    el('span', { class: 'to' }, c.to),
    el('span', { class: 'n' }, c.undone ? 'undone' : c.count || `${c.items.length} items`)));

  const list = el('ul', { class: 'change-list' });
  const drawList = (all) => {
    const shown = all ? c.items : c.items.slice(0, 3);
    list.replaceChildren(...shown.map((text) => el('li', {}, text)),
      ...(!all && c.items.length > 3 ? [el('li', { class: 'more' }, `+ ${c.items.length - 3} more`)] : []));
  };
  drawList(false);
  card.append(list);

  const foot = el('div', { class: 'change-f' });
  if (!c.undone) {
    foot.append(el('button', {
      class: 'btn sm ghost',
      onClick: () => { drawList(true); foot.replaceChildren(...editFoot(m, card, list)); },
    }, 'Show all'));
    foot.append(el('button', { class: 'btn sm ghost', onClick: () => undoCard(m) }, 'Undo'));
  }
  card.append(foot);
  return card;
}

/** "Show all" swaps the preview for the editable list of what actually changed. */
function editFoot(m, card, list) {
  const c = m.change;
  const editor = el('div', { class: 'change-edit' });
  list.replaceWith(editor);
  const drawEditor = () => {
    const rows = c.ids.map((id) => getTask(id)).filter(Boolean);
    if (!rows.length) { editor.replaceChildren(el('div', { class: 'muted small pad-y-8' }, 'Nothing left to edit.')); return; }
    editor.replaceChildren(...rows.map((t) => c.edit === 'blocks' ? blockRow(t, drawEditor) : taskEditRow(t, drawEditor)));
  };
  drawEditor();
  return [
    el('span', { class: 'muted small grow' }, c.edit === 'blocks' ? 'Change a time or send one back to the backlog.' : 'Edit, re-time or remove any of these.'),
    c.undone ? null : el('button', { class: 'btn sm ghost', onClick: () => undoCard(m) }, 'Undo all'),
  ].filter(Boolean);
}

function taskEditRow(t, redraw) {
  const title = el('input', { class: 'pt', value: t.content, 'aria-label': 'Task name' });
  title.addEventListener('keydown', (e) => e.stopPropagation());
  title.addEventListener('change', () => { updateTask(t.id, { content: title.value.trim() || t.content }); });
  return el('div', { class: 'prop' },
    el('div', { class: 'pb' }, title,
      el('div', { class: 'pm' },
        el('button', { class: 'chip', onClick: (e) => durationMenu(e.currentTarget, t.duration, (d) => { updateTask(t.id, { duration: d }); redraw(); }) }, t.duration ? fmtDur(t.duration) : 'No estimate'),
        el('button', { class: 'chip', onClick: (e) => datePickerMenu(e.currentTarget, t.due, (d) => { updateTask(t.id, { due: d }); redraw(); }) }, t.due?.date ? fmtDate(t.due.date) : 'No date'),
        el('button', { class: 'chip', onClick: () => openDetail(t.id) }, 'Open'))),
    el('button', { class: 'iconbtn sm', title: 'Remove this one', 'aria-label': 'Remove', onClick: () => { snapshot('remove task'); deleteTask(t.id); redraw(); } }, icon('x')));
}

function blockRow(t, redraw) {
  const b = (t.timeBlock || [])[0];
  return el('div', { class: 'prop' },
    el('div', { class: 'pb' },
      el('div', { class: 'pt' }, t.content),
      el('div', { class: 'pm' },
        b ? el('span', { class: 'chip' }, `${fmtDate(b.start.slice(0, 10), { weekday: false })} ${fmtTime(b.start.slice(11))}–${fmtTime(b.end.slice(11))}`) : el('span', { class: 'chip' }, 'Not scheduled'),
        (t.timeBlock || []).length > 1 ? el('span', {}, `${t.timeBlock.length} sessions`) : null,
        el('button', { class: 'chip', onClick: () => openDetail(t.id) }, 'Open'))),
    b ? el('button', {
      class: 'iconbtn sm', title: 'Send back to the backlog', 'aria-label': 'Unschedule',
      onClick: () => { snapshot('unschedule'); updateTask(t.id, { timeBlock: [] }); redraw(); },
    }, icon('x')) : null);
}

function undoCard(m) {
  undoChange(m.change);
  count('cmd_undone');
  save(); draw();
  toast('Reverted');
}

/* ---- asking for specifics before making anything ----
   Like a coding assistant checking before it acts: one question at a time, with a tab for each so you
   can see how many there are and jump about. Picking a single answer moves on to the next; Next leaves
   one unanswered, Skip all lets it go ahead on its best guess, and Continue on the last sends what you
   gave. Picks and the current question are kept on the message, so a redraw (or another device) shows
   them where they were left. A question can ask for an explanation (a bigger box) or for a document they have
   (attach or drop it here, or type instead); either is skippable like the rest. */
function questionCard(m) {
  if (m.status !== 'asking') {
    const lines = m.status === 'answered'
      ? m.questions.map((q, i) => el('div', { class: 'ask-line' }, q.header ? el('span', { class: 'ask-tag' }, q.header) : null, m.answers?.[i] || 'No preference'))
      : [el('div', { class: 'ask-line muted' }, m.status === 'skipped' ? 'Skipped. Going with my best guess.' : 'Not answered.')];
    return el('div', { class: 'ask done' }, ...lines);
  }
  const picks = m.picks ||= m.questions.map(() => ({ chosen: [], other: '' }));
  const n = m.questions.length;
  const step = Math.min(m.step || 0, n - 1);
  const last = step === n - 1;
  const q = m.questions[step], p = picks[step];
  const card = el('div', { class: 'ask' + (q.input === 'file' ? ' wants-file' : '') });
  // a file chosen while the thread redrew arrives at a card that has gone: draw the thread instead
  const redraw = () => { save(); if (card.isConnected) card.replaceWith(questionCard(m)); else draw(); };
  const goTo = (i) => { m.step = i; redraw(); };
  const given = (i) => answerFiles.get(`${m.id}:${i}`) || [];
  const has = (i) => picks[i].chosen.length > 0 || !!picks[i].other.trim() || given(i).length > 0;
  const answered = () => picks.some((_, i) => has(i));
  const take = (got) => { answerFiles.set(`${m.id}:${step}`, [...given(step), ...got]); redraw(); };
  if (q.input === 'file') dropInto.set(card, take);

  if (n > 1) card.append(el('div', { class: 'ask-tabs', role: 'tablist', 'aria-label': 'Questions' },
    ...m.questions.map((x, i) => el('button', {
      type: 'button', role: 'tab', class: 'ask-tab' + (i === step ? ' on' : '') + (has(i) ? ' done' : ''),
      'aria-selected': String(i === step), onClick: () => goTo(i),
    }, has(i) ? icon('check') : null, x.header || `Question ${i + 1}`))));

  const go = el('button', {
    class: 'btn sm accent-fill', disabled: last && !answered(),
    onClick: () => (last ? answer(m, true) : goTo(step + 1)),
  }, last ? 'Continue' : 'Next');
  const long = !!q.input;                    // an explanation, or a document described instead of attached
  const other = el(long ? 'textarea' : 'input', {
    class: 'inp ask-other' + (long ? ' long' : ''), value: p.other, rows: long ? 3 : null, 'aria-label': `${q.question} Your own answer`,
    placeholder: q.input === 'file' ? 'Or paste it, or describe it…' : q.input === 'text' ? 'In your own words…' : q.options.length ? 'Something else…' : 'Your answer',
    onInput: (e) => {
      p.other = e.target.value;
      if (!q.multi && p.other.trim() && p.chosen.length) {
        p.chosen = [];
        card.querySelectorAll('.ask-opt.on').forEach((b) => { b.classList.remove('on'); b.setAttribute('aria-checked', 'false'); });
      }
      go.disabled = last && !answered();
    },
    onKeydown: (e) => {
      if (e.key !== 'Enter' || (long && e.shiftKey)) return;   // in the bigger box, Shift+Enter starts a new line
      e.preventDefault();
      if (!last) goTo(step + 1);
      else if (answered()) answer(m, true);
    },
  });
  const attach = q.input === 'file' ? el('div', { class: 'ask-files' },
    ...given(step).map((f, j) => el('span', { class: 'chip' }, icon('file'), f.name,
      el('button', { class: 'chip-x', type: 'button', 'aria-label': `Remove ${f.name}`, onClick: () => { answerFiles.set(`${m.id}:${step}`, given(step).filter((_, x) => x !== j)); redraw(); } }, icon('x')))),
    el('button', { class: 'btn sm ghost', type: 'button', onClick: () => pickFiles(take) }, icon('paperclip'), given(step).length ? 'Attach another' : 'Attach a file'),
    el('span', { class: 'muted small' }, 'or drop it here')) : null;
  card.append(el('div', { class: 'ask-q' },
    el('div', { class: 'ask-qh' },
      n === 1 && q.header ? el('span', { class: 'ask-tag' }, q.header) : null,
      el('span', { class: 'grow' }, q.question),
      q.multi ? el('span', { class: 'ask-hint' }, 'Pick any') : null),
    el('div', { class: 'ask-opts', role: q.multi ? 'group' : 'radiogroup', 'aria-label': q.question },
      ...q.options.map((o, j) => {
        const on = p.chosen.includes(j);
        return el('button', {
          type: 'button', class: 'ask-opt' + (on ? ' on' : ''), role: q.multi ? 'checkbox' : 'radio', 'aria-checked': String(on),
          onClick: () => {
            if (q.multi) p.chosen = on ? p.chosen.filter((x) => x !== j) : [...p.chosen, j];
            else {
              p.chosen = on ? [] : [j]; p.other = '';
              if (!on && !last) m.step = step + 1;             // one answer to give: on to the next
            }
            redraw();
          },
        }, el('span', { class: 'ask-mark' }, on ? icon('check') : null),
        el('span', { class: 'ask-ol' }, el('b', {}, o.label), o.description ? el('span', {}, o.description) : null));
      }),
      attach,
      other)));
  card.append(el('div', { class: 'ask-f' },
    el('span', { class: 'muted small grow' }, n > 1 ? `${step + 1} of ${n}` : 'Or skip, and I’ll go with my best guess.'),
    el('button', { class: 'btn sm ghost', onClick: () => answer(m, false) }, n > 1 ? 'Skip all' : 'Skip'),
    step > 0 ? el('button', { class: 'btn sm ghost', onClick: () => goTo(step - 1) }, 'Back') : null,
    go));
  return card;
}

/* ---- what Assist kept in its memory, and the occasional question that adds to it ---- */
function memoryLines(m) {
  const host = el('div', { class: 'mem' });
  for (const n of m.memory.added || []) {
    host.append(el('div', { class: 'mem-line' + (n.gone ? ' gone' : '') }, icon('brain'),
      el('span', { class: 'grow' }, n.gone ? 'Forgotten: ' : 'Remembered: ', `“${n.text}”`),
      n.gone ? null : el('button', { class: 'btn xs ghost', onClick: () => { removeNote(n.id); n.gone = true; save(); draw(); } }, 'Forget')));
  }
  for (const text of m.memory.forgot || []) host.append(el('div', { class: 'mem-line gone' }, icon('brain'), el('span', { class: 'grow' }, `Forgot: “${text}”`)));
  return host;
}

/* One question about how the user likes to work. The answer goes straight into memory, with no
   second model call: the note is the question and what they said. */
function preferenceCard(m) {
  const p = m.preference;
  if (p.status !== 'asking') {
    return el('div', { class: 'ask done' }, el('div', { class: 'ask-line' + (p.status === 'saved' ? '' : ' muted') }, icon('brain'),
      el('span', { class: 'grow' }, p.status === 'saved' ? `Saved to memory: ${p.answer}` : 'Skipped.'),
      p.status === 'saved' ? el('button', { class: 'btn xs ghost', onClick: () => { removeNote(p.noteId); p.status = 'skipped'; save(); draw(); } }, 'Undo') : null));
  }
  const card = el('div', { class: 'ask' });
  const settle = (answer) => {
    if (answer) { const note = addNote(`${p.question} → ${answer}`, 'asked'); Object.assign(p, { status: 'saved', answer, noteId: note?.id }); }
    else p.status = 'skipped';
    save(); card.replaceWith(preferenceCard(m));
  };
  const other = el('input', {
    class: 'inp ask-other', placeholder: 'Something else…', 'aria-label': `${p.question} Your own answer`,
    onKeydown: (e) => { if (e.key === 'Enter' && e.target.value.trim()) { e.preventDefault(); settle(e.target.value.trim()); } },
  });
  card.append(el('div', { class: 'ask-q' },
    el('div', { class: 'ask-qh' }, el('span', { class: 'ask-tag' }, p.header), el('span', { class: 'grow' }, p.question)),
    el('div', { class: 'ask-opts', role: 'radiogroup', 'aria-label': p.question },
      ...p.options.map((o) => el('button', { type: 'button', class: 'ask-opt', role: 'radio', 'aria-checked': 'false', onClick: () => settle(o) },
        el('span', { class: 'ask-mark' }), el('span', { class: 'ask-ol' }, el('b', {}, o)))),
      other)),
    el('div', { class: 'ask-f' },
      el('span', { class: 'muted small grow' }, 'So Assist plans this way for you from now on.'),
      el('button', { class: 'btn sm ghost', onClick: () => settle(null) }, 'Skip')));
  return card;
}

async function answer(m, gave) {
  if (busy || m.status !== 'asking') return;
  m.status = gave ? 'answered' : 'skipped';
  const given = gave ? m.questions.map((_, i) => answerFiles.get(`${m.id}:${i}`) || []) : [];
  // An attached document reads back as its name; the file itself goes with the turn, as any attachment does, so what
  // it proposes waits for a yes.
  if (gave) m.answers = m.questions.map((q, i) => [...m.picks[i].chosen.map((j) => q.options[j].label), m.picks[i].other.trim(), ...given[i].map((f) => `${f.name} (attached)`)].filter(Boolean).join(', ') || null);
  forgetFiles(m);
  delete m.picks; delete m.step;
  save(); draw();
  count(gave ? 'q_answered' : 'q_skipped');
  const sent = given.flat();
  if (sent.length) count('q_file');
  busy = true;
  await ask(gave ? 'Those are my answers. Go ahead.' : 'Skip the questions and go ahead.', sent, { followUp: true });
  busy = false;
}

const forgetFiles = (m) => m.questions.forEach((_, i) => answerFiles.delete(`${m.id}:${i}`));

/** A question card left unanswered when something else is sent stops waiting. Returns how many did; files attached to
    an answer are added to `carry`, since they were given for this request. */
function dropOpenQuestions(carry = []) {
  let n = 0;
  for (const m of activeThread()?.messages || []) {
    if (m.status !== 'asking') continue;
    m.questions.forEach((_, i) => carry.push(...(answerFiles.get(`${m.id}:${i}`) || [])));
    forgetFiles(m);
    m.status = 'dropped'; delete m.picks; delete m.step; n++;
  }
  return n;
}

/* ---- free-text actions that need a yes before they happen ---- */
function actionCard(m) {
  const card = el('div', { class: 'change' });
  card.append(el('div', { class: 'change-h' },
    el('span', { class: 'from' }, m.status === 'pending' ? 'Proposed' : 'Applied'),
    el('span', { class: 'n' }, `${m.actions.length} change${m.actions.length > 1 ? 's' : ''}`)));
  const list = el('ul', { class: 'change-list' });
  list.replaceChildren(...m.actions.map((a, i) => {
    const d = describe(a);
    const row = el('li', {}, el('strong', {}, d.verb), ' ', d.text, d.meta ? el('span', { class: 'muted' }, ' · ' + d.meta) : null);
    if (m.status === 'pending') row.prepend(el('input', {
      class: 'cbx', type: 'checkbox', checked: m.keep[i], 'aria-label': `Include: ${d.text}`,
      onChange: (e) => { m.keep[i] = e.target.checked; },
    }), ' ');
    if (m.status === 'cancelled' || (m.keep && !m.keep[i] && m.status === 'applied')) row.classList.add('more');
    return row;
  }));
  card.append(list);
  const foot = el('div', { class: 'change-f' });
  if (m.status === 'pending') {
    foot.append(
      el('button', { class: 'btn sm ghost', onClick: () => { m.status = 'cancelled'; save(); draw(); count('ask_cancelled'); } }, 'Cancel'),
      el('button', {
        class: 'btn sm accent-fill', onClick: () => {
          const picked = m.actions.filter((_, i) => m.keep[i]);
          m.undo = { created: [], before: before(picked.filter((a) => a.id).map((a) => a.id)) };
          const res = applyActions(picked);
          const created = state.tasks.filter((t) => t.aiMeta?.at && Date.now() - t.aiMeta.at < 3000).map((t) => t.id);
          m.undo.created = created;
          m.undo.projects = res.projects;
          m.status = 'applied'; m.result = res;
          save(); draw(); toastUndo(`Assistant ${summarize(res)}`);
          count('ask_applied'); count('add_ai', res.added);
        },
      }, 'Apply'));
  } else {
    foot.append(el('span', { class: 'muted small grow' }, m.status === 'cancelled' ? 'Not applied.' : `Done — ${summarize(m.result)}.`));
    if (m.status === 'applied' && m.undo) foot.append(el('button', { class: 'btn sm ghost', onClick: () => { undoChange({ undo: m.undo }); m.status = 'cancelled'; save(); draw(); count('ask_undone'); } }, 'Undo'));
  }
  card.append(foot);
  return card;
}

/* ============================ running things ============================ */
async function runCommand(cmdName, ctx = {}) {
  const command = findCommand(cmdName);
  if (!command) return;
  if (!activeThread()) newThread();
  dropOpenQuestions();
  addMessage({ id: uid('m'), role: 'user', text: cmdName + (ctx.text ? ' ' + ctx.text : '') });
  const msg = addMessage({ id: uid('m'), role: 'assistant', thinking: labelFor(cmdName), cmd: cmdName.slice(1) });
  draw('end');
  count(`cmd_${cmdName.slice(1)}`);
  try {
    const res = await command.run({ ...ctx, projectId: ctx.projectId ?? currentProjectId() });
    Object.assign(msg, { thinking: null, text: res.text, note: res.note || null, change: res.change || null, pick: res.pick || false });
    if (res.report) live.set(msg.id, res.report);
    if (res.change) count('cmd_change');
    if (!res.pick) tried(cmdName.slice(1));            // asking which task to use isn't having done it
  } catch (e) {
    Object.assign(msg, { thinking: null, error: e.message || String(e) });
    count('cmd_error');
  }
  save(); draw(msg.id);
}

/* Something the tour asks for has run: tick it, and if its card is up, turn the card to what's next (or, for the last
   one, say the tour is finished, which otherwise a toast says). */
function tried(...ids) {
  const last = ids.filter((id) => tourDid(id)).length > 0 && tourFinished();
  if (ids.includes(coachStep)) drawCoach?.();
  else if (last) toast('That’s everything Assist does. Press A any time to ask it something.', { ms: 7000 });
}

const labelFor = (cmd) => ({
  '/brief': 'Reading your day', '/breakdown': 'Working out the steps', '/review': 'Reviewing the plan',
  '/timeblock': 'Fitting the work in', '/extract': 'Reading your notes', '/week': 'Looking back at the week',
}[cmd] || 'Thinking');

const currentProjectId = () => (state.ui.view?.type === 'project' ? state.ui.view.id : undefined);

async function ask(text, sent, { followUp = false, voice = false } = {}) {
  if (!chatReady()) {
    const m = addMessage({ id: uid('m'), role: 'assistant', text: 'Questions in your own words need a model. Sign in, or add your own key in Settings → Assistant. The `/` commands work without one.' });
    save(); draw(m.id); return;
  }
  const t = activeThread();
  const history = t.messages.filter((m) => !m.thinking && !m.error).map((m) => ({ role: m.role, text: turnText(m) }));
  const msg = addMessage({ id: uid('m'), role: 'assistant', thinking: 'Thinking' });
  draw('end');
  count('ask'); if (voice) count('ask_voice'); if (sent.length) count('ask_file');
  try {
    const { reply, actions, questions, memory, preference, unsure } = await askAssistant(history, text, sent, { noQuestions: followUp, voice });
    const kept = applyMemory(memory);
    count('mem_added', kept.added.length);
    tried('ask', ...(kept.added.some((n) => n.source === 'told') ? ['remember'] : []));
    if (kept.added.length || kept.forgot.length) msg.memory = { added: kept.added.map((n) => ({ id: n.id, text: n.text, source: n.source })), forgot: kept.forgot };
    if (questions.length) {
      Object.assign(msg, { thinking: null, text: reply || 'A quick check first, so this comes out right:', questions, status: 'asking' });
      save(); draw(msg.id); count('ask_questions'); if (unsure) count('ask_unsure'); return;
    }
    Object.assign(msg, { thinking: null, text: reply || (msg.memory ? 'Noted.' : 'I couldn’t find anything to do there.'), actions, keep: actions.map(() => true) });
    if (preference) { msg.preference = { ...preference, status: 'asking' }; state.memory.lastPrefAt = Date.now(); }
    if (actions.length) {
      // a misheard word shouldn't become a task unseen, so speech waits for a yes, as a file does
      if (needsApproval(actions, sent.length > 0 || voice)) msg.status = 'pending';
      else {
        msg.undo = { created: [], before: before(actions.filter((a) => a.id).map((a) => a.id)) };
        msg.result = applyActions(actions);
        msg.undo.created = state.tasks.filter((x) => x.aiMeta?.at && Date.now() - x.aiMeta.at < 3000).map((x) => x.id);
        msg.undo.projects = msg.result.projects;
        msg.status = 'applied';
        toastUndo(`Assistant ${summarize(msg.result)}`);
        count('ask_applied'); count('add_ai', msg.result.added);
      }
    } else count('ask_plain');
  } catch (e) {
    Object.assign(msg, { thinking: null, error: e.message || String(e) });
    count('ask_error');
  }
  save(); draw(msg.id);
}

/* ============================ composer ============================

   A `/` command is picked, not just typed: the menu narrows as you
   type, Tab or Enter locks the top match in as a chip, and whatever
   you type after it is read as context by the command itself. The
   chip is what makes that legible — until it is there, the words you
   are typing are still a question.
   =================================================================== */
function composer() {
  const wrap = el('div', { class: 'ai-compose' });
  const chips = el('div', { class: 'ai-chips', role: 'group', 'aria-label': 'Suggested actions' });
  const fileChips = el('div', { class: 'chat-files' });
  const box = el('div', { class: 'ai-box' });
  const cmdRow = el('div', { class: 'cmd-row', hidden: true });
  input = el('textarea', { rows: 2, 'aria-label': 'Message Assist', placeholder: ASK_PH });
  input.value = draft; draft = '';
  const hint = el('span', { class: 'ai-hint' }, 'Type / for actions');
  const slashBtn = el('button', { class: 'slash-btn', type: 'button', 'aria-label': 'Actions', title: 'Actions', onClick: onSlashBtn }, '/');

  let menuNode = null, menuIndex = 0, matches = [], active = null;
  const autosize = () => { input.style.height = 'auto'; input.style.height = Math.min(180, input.scrollHeight) + 'px'; };

  const drawFiles = () => fileChips.replaceChildren(...files.map((f, i) => el('span', { class: 'chip' }, icon('file'), f.name,
    el('button', { class: 'chip-x', 'aria-label': `Remove ${f.name}`, onClick: () => { files.splice(i, 1); drawFiles(); } }, icon('x')))));
  drawFiles();                                 // files dropped while it was closed, or left from before it closed
  addToComposer = (got) => { files.push(...got); drawFiles(); input.focus(); };

  // A pasted screenshot or file is attached. Rich text from another app often carries a picture of itself, so a
  // paste with HTML in it stays a paste of text.
  input.addEventListener('paste', async (e) => {
    const list = pastedFiles(e);
    if (!list.length || [...e.clipboardData.types].includes('text/html')) return;
    e.preventDefault();
    const got = await readFiles(list);
    if (got.length) addToComposer(got);
  });

  /* ---- the picked command, shown as a chip you keep typing after ---- */
  function setCommand(c, { focus = true } = {}) {
    active = c;
    cmdRow.hidden = !c;
    box.classList.toggle('has-cmd', !!c);
    input.placeholder = c ? `${c.arg} — or press Enter to run` : ASK_PH;
    hint.textContent = c ? 'Enter runs it · Esc clears' : 'Type / for actions';
    cmdRow.replaceChildren(...(c ? [
      el('span', { class: 'cmd-chip' },
        el('span', { class: 'c' }, c.cmd),
        el('span', { class: 'l' }, c.title),
        el('button', { class: 'chip-x', type: 'button', 'aria-label': `Clear ${c.cmd}`, onClick: () => setCommand(null) }, icon('x'))),
      el('span', { class: 'cmd-arg' }, c.arg),
    ] : []));
    if (focus) input.focus();
  }

  /* ---- the / menu, narrowing as you type ---- */
  const queryOf = () => (input.value.startsWith('/') ? input.value.slice(1).split(/\s/)[0].toLowerCase() : '');

  function filterCommands(q) {
    if (!q) return COMMANDS.slice();
    const scored = COMMANDS.map((c) => {
      const name = c.cmd.slice(1);
      // a letter or two should only match the command itself; prose matches need a real word
      const s = name.startsWith(q) ? 4 : q.length > 1 && name.includes(q) ? 3
        : q.length > 2 && c.title.toLowerCase().includes(q) ? 2
        : q.length > 2 && c.desc.toLowerCase().includes(q) ? 1 : 0;
      return { c, s };
    }).filter((x) => x.s > 0);
    return sortBy(scored, (x) => -x.s).map((x) => x.c);
  }

  function closeMenu() {
    menuNode?.remove(); menuNode = null;
    box.classList.remove('slash'); slashBtn.classList.remove('on');
  }

  function openMenu(q = queryOf()) {
    matches = filterCommands(q);
    if (!matches.length) return closeMenu();          // nothing matches: get out of the way
    menuIndex = 0;
    if (!menuNode) {
      menuNode = el('div', { class: 'slash-menu', role: 'menu', 'aria-label': 'Assist actions' });
      wrap.append(menuNode);
      box.classList.add('slash'); slashBtn.classList.add('on');
    }
    menuNode.replaceChildren(
      el('div', { class: 'hd' },
        el('span', {}, q ? `Actions matching /${q}` : 'Actions'),
        el('span', { class: 'tab-hint' }, el('span', { class: 'kbd' }, 'Tab'), 'to pick')),
      ...matches.map((c, i) => el('button', {
        class: 'slash-item' + (i === menuIndex ? ' on' : ''), type: 'button', role: 'menuitem',
        onMouseEnter: () => { menuIndex = i; paintMenu(); },
        onClick: () => pickCommand(c),
      }, el('span', { class: 'cmd' }, c.cmd),
        el('span', { class: 'st' }, el('b', {}, c.title), el('span', {}, c.desc)))));
  }

  const paintMenu = () => [...(menuNode?.querySelectorAll('.slash-item') || [])]
    .forEach((n, i) => n.classList.toggle('on', i === menuIndex));

  function pickCommand(c) {
    closeMenu();
    input.value = input.value.replace(/^\/\S*\s*/, '');   // the typed command becomes the chip
    autosize();
    setCommand(c);
  }

  function onSlashBtn() {
    if (active) return setCommand(null);
    if (menuNode) { closeMenu(); input.focus(); return; }
    if (!input.value) input.value = '/';
    openMenu(input.value.startsWith('/') ? queryOf() : '');
    input.focus();
  }

  input.addEventListener('keydown', (e) => {
    e.stopPropagation();                       // the global shortcuts would eat letters typed here
    if (listening && e.key === 'Escape') { e.preventDefault(); listening.cancel(); return; }
    if (menuNode) {
      if (e.key === 'ArrowDown') { e.preventDefault(); menuIndex = (menuIndex + 1) % matches.length; paintMenu(); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); menuIndex = (menuIndex - 1 + matches.length) % matches.length; paintMenu(); return; }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); pickCommand(matches[menuIndex]); return; }
      if (e.key === 'Escape') { e.preventDefault(); closeMenu(); return; }
    }
    if (active && e.key === 'Escape') { e.preventDefault(); setCommand(null); return; }
    if (e.key === 'Escape') { e.preventDefault(); closeAI(); return; }
    // backspace against the chip takes the command off, the way any chip field behaves
    if (active && e.key === 'Backspace' && input.selectionStart === 0 && input.selectionEnd === 0) {
      e.preventDefault(); setCommand(null); return;
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  });

  input.addEventListener('input', () => {
    autosize();
    if (!input.value.trim()) spoken = false;   // cleared: whatever comes next is typed
    if (active) return;                        // locked in: everything typed now is context
    const typed = input.value.match(/^(\/\w+)\s([\s\S]*)$/);
    const c = typed && findCommand(typed[1]);
    if (c) { input.value = typed[2]; autosize(); closeMenu(); setCommand(c); return; }   // typed in full, then a space
    if (input.value.startsWith('/')) openMenu();
    else closeMenu();
  });

  function reset() {
    input.value = ''; files = []; drawFiles(); autosize(); closeMenu(); setCommand(null, { focus: false });
  }

  async function send() {
    if (listening) { sendWhenDone = true; listening.stop(); return; }   // Done: stop, and send what was said
    const text = input.value.trim();
    if (busy || (!active && !text && !files.length)) return;
    const viaVoice = spoken && !files.length; spoken = false;
    let sent = files;
    if (!activeThread()) newThread();

    let command = active, rest = text;
    if (!command) {                            // typed and sent in one go, without picking
      const slash = text.match(/^(\/\w+)\s*([\s\S]*)$/);
      const c = slash && findCommand(slash[1]);
      if (c) { command = c; rest = slash[2]; }
    }
    if (command) {
      reset();
      busy = true;
      await runCommand(command.cmd, { text: rest, files: sent });
      busy = false;
      input.focus();
      return;
    }

    busy = true;
    const carried = [];
    const replying = dropOpenQuestions(carried) > 0;    // typing an answer instead of picking still counts as one
    sent = [...sent, ...carried];
    addMessage({ id: uid('m'), role: 'user', text: text || 'Turn this into tasks.', files: sent.map((f) => f.name), ...(viaVoice ? { voice: true } : {}) });
    reset();
    draw('end');
    await ask(text || 'Turn this into tasks.', sent, { followUp: replying, voice: viaVoice });
    busy = false;
    input.focus();
  }

  const drawChips = () => chips.replaceChildren(...suggestionsFor(state.ui.view).map((label) => el('button', {
    class: 'chip-sugg', type: 'button',
    onClick: () => {
      const c = CHIP_COMMANDS[label];
      if (c) runCommand(c.cmd, c.text ? { text: c.text } : {});
      else { input.value = label; autosize(); input.focus(); }
    },
  }, label)));
  drawChips();

  refreshChips = drawChips;

  /* Talking to Assist: say everything that's on your mind and it comes back as tasks, like typing a long
     request. The words appear in the box as they are heard. Done (the Send button) sends them; the mic,
     now a stop button, keeps them in the box to fix first; Esc throws them away. */
  let listening = null, sendWhenDone = false, spoken = false;
  const sendBtn = el('button', { class: 'btn accent-fill', type: 'button', onClick: send }, 'Send');
  const micBtn = voiceSupported() ? el('button', {
    class: 'iconbtn lg mic-btn', type: 'button', 'aria-label': 'Talk to Assist', title: 'Talk: say everything you need to do',
    onClick: () => (listening ? listening.stop() : startListening()),
  }, icon('mic')) : null;
  function startListening() {
    if (busy) return;
    closeMenu(); setCommand(null, { focus: false });
    const before = input.value.trim();
    const shown = hint.textContent;
    sendWhenDone = false;
    box.classList.add('listening'); micBtn.classList.add('on'); micBtn.replaceChildren(icon('stop'));
    micBtn.setAttribute('aria-label', 'Stop listening'); micBtn.title = 'Stop, and keep the text to edit';
    input.readOnly = true; input.placeholder = 'Listening… say everything you need to do';
    hint.textContent = 'Listening · Done sends it';
    sendBtn.textContent = 'Done';
    const show = (text) => { input.value = text; autosize(); input.scrollTop = input.scrollHeight; };
    listening = listen({
      onText: (heard, interim) => show([before, heard, interim].filter(Boolean).join(' ')),
      onEnd: (heard, error) => {
        listening = null;
        box.classList.remove('listening'); micBtn.classList.remove('on'); micBtn.replaceChildren(icon('mic'));
        micBtn.setAttribute('aria-label', 'Talk to Assist'); micBtn.title = 'Talk: say everything you need to do';
        input.readOnly = false; input.placeholder = ASK_PH;
        hint.textContent = shown; sendBtn.textContent = 'Send';
        show([before, heard].filter(Boolean).join(' '));
        if (heard) spoken = true;
        if (error) toast(error, { ms: 7000 });
        input.focus();
        if (sendWhenDone && heard && !error) send();
      },
    });
  }
  hush = () => listening?.cancel();

  box.append(cmdRow, input, el('div', { class: 'ai-drophint', 'aria-hidden': 'true' }, icon('paperclip'), 'Drop to attach: PDFs, images, text'), el('div', { class: 'row' },
    el('button', { class: 'iconbtn lg', type: 'button', 'aria-label': 'Attach a file', title: 'Attach a PDF, image or text file (or drop one here)', onClick: () => pickFiles((got) => addToComposer(got)) }, icon('paperclip')),
    micBtn,
    slashBtn,
    hint,
    sendBtn));
  /* A tour step written in, ready for Enter, with its card above: why it is worth doing, then what's next. */
  const coachEl = el('div', { class: 'tour-slot' });
  drawCoach = () => {
    const card = coachStep && tourCoach(coachStep, {
      onTry: (id) => primeComposer(primeFor(id)),
      onClose: () => { coachStep = null; drawCoach(); },
    });
    coachEl.replaceChildren(...(card ? [card] : []));
  };
  primeComposer = ({ step, cmd, text }) => {
    if (listening) listening.cancel();
    spoken = false;
    closeMenu();
    setCommand(cmd ? findCommand(cmd) : null, { focus: false });
    input.value = text || ''; autosize();
    coachStep = step; drawCoach();
    input.focus(); input.setSelectionRange(input.value.length, input.value.length);
  };

  wrap.append(chips, fileChips, coachEl, box);
  setTimeout(() => { autosize(); input?.focus(); }, 30);
  return wrap;
}

/* ============================ reports ============================ */
function renderReport(report) {
  const host = el('div', { class: 'report' });
  const { kind, data } = report;
  if (kind === 'brief') briefReport(host, data);
  if (kind === 'review') reviewReport(host, data.res, data.project, data.label);
  if (kind === 'week') weekReport(host, data);
  if (kind === 'unplaced') unplacedReport(host, data);
  return host;
}

function briefReport(host, plan) {
  const capPct = Math.round((plan.load / Math.max(1, plan.cap)) * 100);
  host.append(el('div', { class: 'load-row' },
    el('span', { class: 'load-k' }, 'Load'),
    el('div', { class: 'grow' }, bar(capPct, capPct > 100 ? 'danger' : capPct > 80 ? 'warn' : 'ok')),
    el('span', { class: 'load-v' }, `${fmtDur(plan.load) || '0m'} / ${fmtDur(plan.cap)}`)));
  for (const s of plan.sections) {
    const card = el('div', { class: 'card2' },
      el('div', { class: 'c2h' },
        s.kind === 'warn' ? el('span', { class: 'sev high' }) : icon(s.kind === 'picks' ? 'target' : 'compass'),
        el('span', {}, s.title)),
      s.body ? el('div', { class: 'c2b' }, md(s.body)) : null);
    for (const t of s.tasks || []) card.append(taskLine(t));
    if (s.kind === 'picks' && s.tasks?.length) card.append(el('div', { class: 'c2f' },
      el('button', { class: 'btn sm assist', onClick: () => runCommand('/timeblock', { taskIds: s.tasks.map((t) => t.id) }) }, icon('zap'), 'Time-block these')));
    host.append(card);
  }
  const pick = nextUp({ limit: 1 })[0];
  if (pick) host.append(el('div', { class: 'card2' },
    el('div', { class: 'c2h' }, icon('play'), el('span', {}, 'Start with')),
    el('div', { class: 'c2b' }, el('strong', {}, pick.task.content),
      el('div', { class: 'muted small mt-4' }, pick.reasons.join(' · ') || 'Highest-ranked open task'),
      el('div', { class: 'c2f' },
        el('button', { class: 'btn sm ghost', onClick: () => openDetail(pick.task.id) }, 'Open'),
        el('button', { class: 'btn sm assist', onClick: () => { snapshot('complete'); toggleTask(pick.task.id); save(); emit(); toastUndo('Completed'); } }, icon('check'), 'Done')))));
}

function reviewReport(host, res, project, label) {
  host.append(el('div', { class: 'score' },
    ring(res.score, 62),
    el('div', { class: 'grow' },
      el('div', { class: 'score-title' }, label ? label[0].toUpperCase() + label.slice(1) : project ? project.name : 'All open work'),
      el('div', { class: 'score-body' }, md(res.summary)))));
  if (!res.findings.length) {
    host.append(emptyState('shield', 'Nothing to flag', 'Capacity, dependencies, dates and wording all check out.'));
    return;
  }
  for (const [sev, label] of [['high', 'Will bite'], ['med', 'Worth fixing'], ['low', 'Minor']]) {
    const items = res.findings.filter((f) => f.severity === sev);
    if (!items.length) continue;
    host.append(el('div', { class: 'group-label' }, `${label} · ${items.length}`));
    for (const f of items) host.append(findingCard(f, project));
  }
}

function findingCard(f, project) {
  const card = el('div', { class: 'card2' + (f.done || f.dismissed ? ' resolved' : '') },
    el('div', { class: 'c2h' },
      el('span', { class: 'sev ' + f.severity }),
      el('span', { class: 'grow' }, f.title),
      f.category === 'reasoning' ? el('span', { class: 'badge' }, 'reasoning') : null,
      f.fromLLM ? el('span', { class: 'badge assist' }, provider() || 'assist') : null),
    el('div', { class: 'c2b' }, md(f.why)));
  if (f.detail) card.append(el('div', { class: 'c2b detail-mono' }, f.detail));
  if (f.evidence?.length) {
    const ev = el('div', { class: 'mt-8' });
    for (const e of f.evidence) ev.append(el('div', {
      class: 'act-item' + (e.taskId ? ' clickable' : ''),
      onClick: () => e.taskId && openDetail(e.taskId),
    }, el('span', { class: 'ad' }, icon('chevronRight')), el('span', {}, e.text)));
    card.append(ev);
  }
  const foot = el('div', { class: 'c2f' });
  // The finding objects live in the report for the session, so what was done here survives a redraw.
  const settle = (key, value) => { f[key] = value; card.replaceWith(findingCard(f, project)); };
  if (f.done || f.dismissed) {
    foot.append(el('span', { class: 'muted small grow' }, f.done ? `Done. ${f.done}` : 'Dismissed.'));
    card.append(foot);
    return card;
  }
  if (f.fix) foot.append(el('button', {
    class: 'btn sm assist', onClick: () => {
      const r = applyFix(f.fix);
      if (r.ui === 'decompose') return runCommand('/breakdown', { taskId: r.payload.taskId });
      if (r.ui === 'schedule') return runCommand('/timeblock', { projectId: project?.id });
      if (r.ui === 'openTask') return openDetail(r.payload.taskId);
      if (r.ui === 'editProject') return import('./sidebar.js').then((mod) => mod.projectModal(getProject(r.payload.projectId)));
      if (r.ui === 'rewrite') return rewriteModal(r.payload.items);
      if (r.ui === 'triage') return triageModal(r.payload);
      if (r.ui === 'review') return staleModal(r.payload.taskIds);
      if (r.message) { toastUndo(r.message); settle('done', r.message); }
    },
  }, icon('zap'), f.fix.label));
  foot.append(el('button', { class: 'btn sm ghost', onClick: () => settle('dismissed', true) }, 'Dismiss'));
  card.append(foot);
  return card;
}

function weekReport(host, r) {
  for (const o of r.observations) {
    host.append(el('div', { class: 'card2' },
      el('div', { class: 'c2h' }, el('span', { class: 'sev ' + (o.tone === 'warn' ? 'med' : 'low') }),
        el('span', { class: 'grow' }, o.tone === 'warn' ? 'Worth noticing' : 'Pattern')),
      el('div', { class: 'c2b' }, md(o.text))));
  }
  if (r.slipped.length) {
    host.append(el('div', { class: 'card2' },
      el('div', { class: 'c2h' }, icon('history'), el('span', {}, 'Slipped this week')),
      ...r.slipped.slice(0, 8).map(taskLine),
      el('div', { class: 'c2f' },
        el('button', {
          class: 'btn sm ghost', onClick: () => {
            snapshot('reschedule slipped');
            r.slipped.forEach((t) => updateTask(t.id, { due: { ...(t.due || {}), date: today() } }, { silent: true }));
            save(); emit(); toastUndo(`Moved ${r.slipped.length} to today`);
          },
        }, 'Move all to today'),
        el('button', { class: 'btn sm assist', onClick: () => runCommand('/timeblock', { taskIds: r.slipped.map((t) => t.id) }) }, icon('zap'), 'Re-plan them'))));
  }
}

function unplacedReport(host, plan) {
  host.append(el('div', { class: 'card2' },
    el('div', { class: 'c2h' }, el('span', { class: 'sev med' }), el('span', {}, `${plan.unplaced.length} could not be placed`)),
    el('div', { class: 'c2b' }, 'The calendar ran out before these did. Cutting scope, widening the window or raising your daily capacity are the three levers.'),
    ...plan.unplaced.slice(0, 6).map((u) => el('div', { class: 'act-item' },
      el('span', { class: 'ad' }, icon('alert')),
      el('span', {}, el('strong', {}, u.task.content), ' — ', u.reason)))));
}

function taskLine(t) {
  return el('div', { class: 'prop clickable', onClick: () => openDetail(t.id) },
    el('span', { class: 'dot lead-dot', style: { background: `var(--p${t.priority})` } }),
    el('div', { class: 'pb' }, el('div', { class: 'pt' }, t.content),
      el('div', { class: 'pm' },
        t.due?.date ? el('span', { 'data-tone': dateTone(t.due.date) }, fmtDate(t.due.date)) : null,
        t.duration ? el('span', {}, fmtDur(t.duration)) : null,
        el('span', {}, getProject(t.projectId)?.name || ''))));
}

/* ---- picking a task when a command needs one ---- */
function taskPicker(onPick, query = '') {
  const wrap = el('div', { class: 'mt-8' });
  const search = el('input', { class: 'inp', placeholder: 'Search tasks', 'aria-label': 'Search tasks', value: query });
  search.addEventListener('keydown', (e) => e.stopPropagation());
  const list = el('div', { class: 'mt-8' });
  const drawList = () => {
    const q = search.value.trim().toLowerCase();
    const open = state.tasks.filter((t) => !t.completed);
    let pool = open.filter((t) => !q || t.content.toLowerCase().includes(q));
    // a whole phrase rarely matches outright, so fall back to the words in it
    const ws = q.split(/\s+/).filter((w) => w.length > 2);
    if (!pool.length && ws.length) pool = open.filter((t) => ws.some((w) => t.content.toLowerCase().includes(w)));
    if (!pool.length) pool = open;
    list.replaceChildren(...sortBy(pool, (t) => -(t.duration || 0)).slice(0, 8).map((t) => el('div', {
      class: 'prop clickable', onClick: () => onPick(t.id),
    }, el('div', { class: 'pb' }, el('div', { class: 'pt' }, t.content),
      el('div', { class: 'pm' }, t.duration ? el('span', { class: 'chip' }, fmtDur(t.duration)) : null,
        el('span', {}, getProject(t.projectId)?.name || ''))))));
  };
  search.addEventListener('input', drawList); drawList();
  wrap.append(search, list);
  return wrap;
}
