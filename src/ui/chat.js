/* ---------------------------------------------------------------
   chat.js — the Ask tab: talk to the assistant about your tasks.
   Replies render as text; proposed changes render as a card that
   is either already applied (with Undo) or waiting for approval.
   The conversation lives in memory and ends with the page.
   --------------------------------------------------------------- */
import { el, icon, clear } from '../util.js';
import { md, toast, toastUndo } from './shell.js';
import { askAssistant, applyActions, needsApproval, describe, summarize, chatReady, ATTACHMENT_TYPES } from '../ai/engine.js';

const MAX_FILE = 10 * 1024 * 1024;
const TEXT_TYPES = ['text/plain', 'text/markdown', 'text/csv'];
const SUGGESTIONS = ['What do I have on Monday?', 'What’s overdue?', 'Move everything overdue to tomorrow', 'Add: call the bank Friday at 2pm'];

/** {role:'user'|'assistant', text, files?, actions?, status?: 'applied'|'pending'|'cancelled', result?, error?, thinking?} */
const convo = [];

export function renderChat(body) {
  if (!chatReady()) {
    body.append(el('div', { class: 'card2' },
      el('div', { class: 'c2h' }, icon('message'), el('span', {}, 'Ask needs a model')),
      el('div', { class: 'c2b' }, 'Sign in (Settings → Sync) to use Taskbook’s assistant, or add your own Claude or Gemini key in Settings → Assistant. The on-device engine can’t hold a conversation.'),
      el('div', { class: 'c2f' },
        el('button', { class: 'btn sm primary', onClick: () => import('./settings.js').then((m) => m.openSettings('account')) }, 'Sign in'),
        el('button', { class: 'btn sm ghost', onClick: () => import('./settings.js').then((m) => m.openSettings('ai')) }, 'Add a key'))));
    return;
  }

  const thread = el('div', { class: 'chat-thread' });
  const chips = el('div', { class: 'chat-files' });
  const input = el('textarea', { class: 'inp chat-input', rows: 2, placeholder: 'Ask about your tasks, or tell me what to change…', spellcheck: 'true' });
  const picker = el('input', { type: 'file', accept: [...ATTACHMENT_TYPES, ...TEXT_TYPES, '.md', '.txt'].join(','), multiple: true, hidden: true });
  let files = [];
  let busy = false;

  const drawFiles = () => chips.replaceChildren(...files.map((f, i) => el('span', { class: 'chip' }, icon('file'), f.name,
    el('button', { class: 'chip-x', title: 'Remove', onClick: () => { files.splice(i, 1); drawFiles(); } }, icon('x')))));

  picker.addEventListener('change', async () => {
    for (const file of [...picker.files]) {
      if (file.size > MAX_FILE) { toast(`${file.name} is over 10 MB`); continue; }
      const isText = TEXT_TYPES.includes(file.type) || /\.(md|txt|csv)$/i.test(file.name);
      if (!isText && !ATTACHMENT_TYPES.includes(file.type)) { toast(`${file.name}: PDFs, images and text files only`); continue; }
      files.push(isText ? { name: file.name, text: await file.text() } : { name: file.name, mimeType: file.type, data: await base64(file) });
    }
    picker.value = '';
    drawFiles();
  });

  // The global shortcuts would otherwise eat letters typed here.
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  });

  const draw = () => {
    thread.replaceChildren(...(convo.length ? convo.map(message) : [empty()]));
    body.scrollTop = body.scrollHeight;
  };

  const empty = () => el('div', { class: 'chat-empty' },
    el('div', { class: 'c2b muted' }, 'Ask about your tasks and schedule, or tell the assistant what to add, move or finish. Attach a PDF or a photo of a list to turn it into tasks.'),
    el('div', { class: 'flex wrap mt-12' }, ...SUGGESTIONS.map((q) => el('button', { class: 'btn sm ghost', onClick: () => { input.value = q; input.focus(); } }, q))));

  function message(m) {
    if (m.role === 'user') {
      return el('div', { class: 'msg you' },
        el('div', { class: 'who' }, 'You'),
        el('div', { class: 'txt' }, m.text),
        m.files?.length ? el('div', { class: 'chat-files' }, ...m.files.map((n) => el('span', { class: 'chip' }, icon('file'), n))) : null);
    }
    const node = el('div', { class: 'msg bot' }, el('div', { class: 'who' }, icon('assist'), 'Assistant'));
    if (m.thinking) { node.append(el('div', { class: 'txt muted' }, 'Thinking…')); return node; }
    if (m.error) { node.append(el('div', { class: 'txt' }, el('span', { class: 'muted' }, `Couldn’t answer: ${m.error}`))); return node; }
    if (m.text) node.append(el('div', { class: 'txt' }, md(m.text)));
    if (m.actions?.length) node.append(actionCard(m));
    return node;
  }

  function actionCard(m) {
    const card = el('div', { class: 'chat-actions' });
    const rows = m.actions.map((a, i) => {
      const d = describe(a);
      const skipped = m.status === 'applied' && m.keep && !m.keep[i];
      return el('div', { class: 'chat-act' + (a.type === 'delete' ? ' danger' : '') + (skipped || m.status === 'cancelled' ? ' skipped' : '') },
        m.status === 'pending'
          ? el('input', { class: 'cbx', type: 'checkbox', checked: m.keep[i], onChange: (e) => { m.keep[i] = e.target.checked; } })
          : null,
        el('div', { class: 'pb' },
          el('div', {}, el('span', { class: 'verb' }, d.verb), ' ', d.text),
          d.meta ? el('div', { class: 'pm' }, d.meta) : null));
    });
    card.append(...rows);
    if (m.status === 'pending') {
      card.append(el('div', { class: 'c2f' },
        el('span', { class: 'muted small grow' }, m.fromFile ? 'From your file — check before adding.' : 'Review these before they happen.'),
        el('button', { class: 'btn sm ghost', onClick: () => { m.status = 'cancelled'; draw(); } }, 'Cancel'),
        el('button', {
          class: 'btn sm primary', onClick: () => {
            const picked = m.actions.filter((_, i) => m.keep[i]);
            m.result = applyActions(picked);
            m.status = 'applied';
            toastUndo(`Assistant ${summarize(m.result)}`);
            draw();
          },
        }, 'Apply')));
    } else {
      card.append(el('div', { class: 'muted small mt-8' },
        m.status === 'cancelled' ? 'Not applied.' : `Done — ${summarize(m.result)}. Undo from the toast, or ⌘Z.`));
    }
    return card;
  }

  async function send() {
    const text = input.value.trim();
    if (busy || (!text && !files.length)) return;
    busy = true;
    const sent = files;
    const history = convo.filter((m) => !m.thinking && !m.error).map((m) => ({
      role: m.role,
      // what the model is told it did, so "undo that" or "and move them to Friday" make sense
      text: m.role === 'assistant' && m.actions?.length ? `${m.text} [${m.status === 'applied' ? summarize(m.result) : m.status}]` : m.text,
    }));
    const you = { role: 'user', text: text || 'Turn this into tasks.', files: sent.map((f) => f.name) };
    const reply = { role: 'assistant', thinking: true };
    convo.push(you, reply);
    input.value = ''; files = []; drawFiles(); draw();

    try {
      const { reply: said, actions } = await askAssistant(history, you.text, sent);
      const fromFile = sent.length > 0;
      Object.assign(reply, { thinking: false, text: said, actions, fromFile, keep: actions.map(() => true) });
      if (actions.length) {
        if (needsApproval(actions, fromFile)) reply.status = 'pending';
        else { reply.result = applyActions(actions); reply.status = 'applied'; toastUndo(`Assistant ${summarize(reply.result)}`); }
      }
      if (!said && !actions.length) reply.text = 'I couldn’t find anything to do there.';
    } catch (e) {
      Object.assign(reply, { thinking: false, error: e.message || String(e) });
    } finally {
      busy = false;
      draw();
      input.focus();
    }
  }

  body.append(
    thread,
    el('div', { class: 'chat-compose' },
      chips,
      input,
      el('div', { class: 'flex' },
        el('button', { class: 'iconbtn', title: 'Attach a PDF, image or text file', onClick: () => picker.click() }, icon('file')),
        picker,
        el('button', { class: 'btn sm ghost', title: 'Start a new conversation', onClick: () => { convo.length = 0; draw(); } }, 'Clear'),
        el('span', { class: 'grow' }),
        el('button', { class: 'btn sm primary', onClick: send }, 'Send'))));
  draw();
  setTimeout(() => input.focus(), 30);
}

const base64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1] || '');
  r.onerror = () => reject(r.error);
  r.readAsDataURL(file);
});
