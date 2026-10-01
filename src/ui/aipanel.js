/* ---------------------------------------------------------------
   aipanel.js — Assist: one conversation, no tabs.

   Everything the assistant can do is either a question typed into the
   composer or a `/` command. A command runs immediately and reports
   back as a change card: what changed, three examples, and a way to
   see every item or undo the lot. Rich read-only output (the brief,
   the plan review) is rebuilt live and never stored in the thread.
   --------------------------------------------------------------- */
import { el, icon, clear, fmtDate, fmtDur, fmtTime, relTime, today, sortBy, sum, uid } from '../util.js';
import {
  state, getTask, getProject, updateTask, deleteTask, toggleTask, snapshot, save, emit,
  activeThread, newThread, addMessage, deleteThread,
} from '../store.js';
import { menu, toast, toastUndo, md, ring, bar, emptyState, confirmDialog } from './shell.js';
import { openDetail } from './detail.js';
import { durationMenu, datePickerMenu } from './pickers.js';
import { COMMANDS, ALIASES, findCommand, undoChange, before, suggestionsFor, CHIP_COMMANDS } from './commands.js';
import { rewriteModal, triageModal, staleModal } from './fixmodals.js';
import {
  applyFix, nextUp, provider, llmStatus, askAssistant, applyActions, needsApproval,
  describe, summarize, chatReady, ATTACHMENT_TYPES,
} from '../ai/engine.js';

const MAX_FILE = 10 * 1024 * 1024;
const TEXT_TYPES = ['text/plain', 'text/markdown', 'text/csv'];

/* Reports are regenerated, never persisted: a thread stays small enough to sync. */
const live = new Map();

let node = null, threadEl = null, input = null, files = [], busy = false, refreshChips = null;

export function openAI(cmd = 'ask', ctx = {}) {
  const p = state.ui.aiPanel || {};
  const command = ALIASES[cmd] || (cmd?.startsWith('/') ? cmd : null);
  state.ui.aiPanel = { key: p.key || uid('ai'), run: command ? { cmd: command, ctx } : null };
  emit();
}
export function closeAI() { state.ui.aiPanel = null; emit(); }

export function renderAI() {
  const p = state.ui.aiPanel;
  if (!p) { node?.remove(); node = null; return; }
  if (!node) build();
  else refreshChips?.();                 // the suggestions follow whichever view you are in
  if (p.run) { const r = p.run; p.run = null; runCommand(r.cmd, r.ctx); }
}

/* ============================ the panel ============================ */
function build() {
  node = el('aside', { class: 'ai-panel', 'aria-label': 'Assist' });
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
  document.body.append(node);
  draw();
}

function startNewThread() {
  if (activeThread()?.messages.length) newThread();
  else if (!activeThread()) newThread();
  save(); draw();
}

function historyMenu(anchor) {
  const threads = state.chat.threads;
  return menu(anchor, [
    { label: 'New chat', icon: 'pen', onClick: startNewThread },
    threads.length ? { sep: true } : null,
    threads.length ? { header: 'Recent' } : null,
    ...threads.slice(0, 12).map((t) => ({
      label: t.title || 'Untitled',
      right: relTime(t.at),
      onClick: () => { state.chat.activeId = t.id; save(); draw(); },
    })),
    threads.length ? { sep: true } : null,
    threads.length ? {
      label: 'Delete this conversation', icon: 'trash', danger: true,
      onClick: async () => {
        const t = activeThread();
        if (t && await confirmDialog({ title: 'Delete conversation?', message: 'This removes the thread from every device you sync with.', confirmLabel: 'Delete', danger: true })) {
          deleteThread(t.id); draw();
        }
      },
    } : null,
  ]);
}

/* ============================ the thread ============================ */
function draw() {
  const t = activeThread();
  const msgs = t?.messages || [];
  threadEl.replaceChildren(...(msgs.length ? msgs.map(message) : [emptyThread()]));
  threadEl.scrollTop = threadEl.scrollHeight;
}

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
    return el('div', { class: 'msg you' }, m.text,
      m.files?.length ? el('div', { class: 'msg-files' }, ...m.files.map((n) => el('span', { class: 'chip' }, icon('file'), n))) : null);
  }
  const body = el('div', { class: 'body' });
  if (m.thinking) body.append(el('div', { class: 'thinking' }, el('span', { class: 'dots' }, el('i'), el('i'), el('i')), m.thinking));
  else if (m.error) body.append(el('div', { class: 'txt muted' }, `Couldn’t finish that: ${m.error}`));
  else {
    if (m.text) body.append(withHighlight(m.text));
    if (m.change) body.append(changeCard(m));
    if (m.actions?.length) body.append(actionCard(m));
    const report = live.get(m.id);
    if (report) body.append(renderReport(report));
    if (m.pick) body.append(taskPicker((id) => runCommand('/breakdown', { taskId: id })));
  }
  return el('div', { class: 'msg bot' }, el('span', { class: 'mark', 'aria-hidden': 'true' }), body);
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
  save(); draw();
  toast('Reverted');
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
      el('button', { class: 'btn sm ghost', onClick: () => { m.status = 'cancelled'; save(); draw(); } }, 'Cancel'),
      el('button', {
        class: 'btn sm accent-fill', onClick: () => {
          const picked = m.actions.filter((_, i) => m.keep[i]);
          m.undo = { created: [], before: before(picked.filter((a) => a.id).map((a) => a.id)) };
          const res = applyActions(picked);
          const created = state.tasks.filter((t) => t.aiMeta?.at && Date.now() - t.aiMeta.at < 3000).map((t) => t.id);
          m.undo.created = created;
          m.status = 'applied'; m.result = res;
          save(); draw(); toastUndo(`Assistant ${summarize(res)}`);
        },
      }, 'Apply'));
  } else {
    foot.append(el('span', { class: 'muted small grow' }, m.status === 'cancelled' ? 'Not applied.' : `Done — ${summarize(m.result)}.`));
    if (m.status === 'applied' && m.undo) foot.append(el('button', { class: 'btn sm ghost', onClick: () => { undoChange({ undo: m.undo }); m.status = 'cancelled'; save(); draw(); } }, 'Undo'));
  }
  card.append(foot);
  return card;
}

/* ============================ running things ============================ */
async function runCommand(cmdName, ctx = {}) {
  const command = findCommand(cmdName);
  if (!command) return;
  if (!activeThread()) newThread();
  addMessage({ id: uid('m'), role: 'user', text: cmdName + (ctx.text ? ' ' + ctx.text : '') });
  const msg = addMessage({ id: uid('m'), role: 'assistant', thinking: labelFor(cmdName) });
  draw();
  try {
    const res = await command.run({ ...ctx, projectId: ctx.projectId ?? currentProjectId() });
    Object.assign(msg, { thinking: null, text: res.text, change: res.change || null, pick: res.pick || false });
    if (res.report) live.set(msg.id, res.report);
  } catch (e) {
    Object.assign(msg, { thinking: null, error: e.message || String(e) });
  }
  save(); draw();
}

const labelFor = (cmd) => ({
  '/brief': 'Reading your day', '/breakdown': 'Working out the steps', '/review': 'Reviewing the plan',
  '/timeblock': 'Fitting the work in', '/extract': 'Reading your notes', '/week': 'Looking back at the week',
}[cmd] || 'Thinking');

const currentProjectId = () => (state.ui.view?.type === 'project' ? state.ui.view.id : undefined);

async function ask(text, sent) {
  if (!chatReady()) {
    addMessage({ id: uid('m'), role: 'assistant', text: 'Questions in your own words need a model. Sign in, or add your own key in Settings → Assistant. The `/` commands work without one.' });
    save(); draw(); return;
  }
  const t = activeThread();
  const history = t.messages.filter((m) => !m.thinking && !m.error).map((m) => ({ role: m.role, text: m.text || '' }));
  const msg = addMessage({ id: uid('m'), role: 'assistant', thinking: 'Thinking' });
  draw();
  try {
    const { reply, actions } = await askAssistant(history, text, sent);
    Object.assign(msg, { thinking: null, text: reply || 'I couldn’t find anything to do there.', actions, keep: actions.map(() => true) });
    if (actions.length) {
      if (needsApproval(actions, sent.length > 0)) msg.status = 'pending';
      else {
        msg.undo = { created: [], before: before(actions.filter((a) => a.id).map((a) => a.id)) };
        msg.result = applyActions(actions);
        msg.undo.created = state.tasks.filter((x) => x.aiMeta?.at && Date.now() - x.aiMeta.at < 3000).map((x) => x.id);
        msg.status = 'applied';
        toastUndo(`Assistant ${summarize(msg.result)}`);
      }
    }
  } catch (e) {
    Object.assign(msg, { thinking: null, error: e.message || String(e) });
  }
  save(); draw();
}

/* ============================ composer ============================ */
function composer() {
  const wrap = el('div', { class: 'ai-compose' });
  const chips = el('div', { class: 'ai-chips', role: 'group', 'aria-label': 'Suggested actions' });
  const fileChips = el('div', { class: 'chat-files' });
  const box = el('div', { class: 'ai-box' });
  input = el('textarea', {
    rows: 2, 'aria-label': 'Message Assist',
    placeholder: 'Ask about your tasks, or tell me what to change…',
  });
  const picker = el('input', { type: 'file', accept: [...ATTACHMENT_TYPES, ...TEXT_TYPES, '.md', '.txt'].join(','), multiple: true, hidden: true });
  const slashBtn = el('button', { class: 'slash-btn', type: 'button', 'aria-label': 'Actions', title: 'Actions', onClick: () => toggleMenu() }, '/');
  let menuNode = null, menuIndex = 0;

  const drawFiles = () => fileChips.replaceChildren(...files.map((f, i) => el('span', { class: 'chip' }, icon('file'), f.name,
    el('button', { class: 'chip-x', 'aria-label': `Remove ${f.name}`, onClick: () => { files.splice(i, 1); drawFiles(); } }, icon('x')))));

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

  /* ---- the / menu ---- */
  function toggleMenu(open = !menuNode) {
    if (!open) { menuNode?.remove(); menuNode = null; box.classList.remove('slash'); slashBtn.classList.remove('on'); return; }
    menuIndex = 0;
    menuNode = el('div', { class: 'slash-menu', role: 'menu', 'aria-label': 'Assist actions' }, el('div', { class: 'hd' }, 'Actions'));
    COMMANDS.forEach((c, i) => menuNode.append(el('button', {
      class: 'slash-item' + (i === menuIndex ? ' on' : ''), type: 'button', role: 'menuitem',
      onMouseEnter: () => { menuIndex = i; paintMenu(); },
      onClick: () => pickCommand(c),
    }, el('span', { class: 'cmd' }, c.cmd),
      el('span', { class: 'st' }, el('b', {}, c.title), el('span', {}, c.desc)))));
    wrap.append(menuNode);
    box.classList.add('slash'); slashBtn.classList.add('on');
  }
  const paintMenu = () => [...(menuNode?.querySelectorAll('.slash-item') || [])].forEach((n, i) => n.classList.toggle('on', i === menuIndex));
  function pickCommand(c) {
    toggleMenu(false);
    const rest = input.value.replace(/^\/\S*\s?/, '').trim();
    input.value = '';
    runCommand(c.cmd, rest ? { text: rest } : {});
  }

  input.addEventListener('keydown', (e) => {
    e.stopPropagation();                       // the global shortcuts would eat letters typed here
    if (menuNode) {
      if (e.key === 'ArrowDown') { e.preventDefault(); menuIndex = (menuIndex + 1) % COMMANDS.length; paintMenu(); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); menuIndex = (menuIndex - 1 + COMMANDS.length) % COMMANDS.length; paintMenu(); return; }
      if (e.key === 'Enter') { e.preventDefault(); pickCommand(COMMANDS[menuIndex]); return; }
      if (e.key === 'Escape') { e.preventDefault(); toggleMenu(false); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  });
  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = Math.min(180, input.scrollHeight) + 'px';
    if (input.value === '/' && !menuNode) toggleMenu(true);
    else if (menuNode && !input.value.startsWith('/')) toggleMenu(false);
  });

  async function send() {
    const text = input.value.trim();
    if (busy || (!text && !files.length)) return;
    const sent = files;
    if (!activeThread()) newThread();

    const slash = text.match(/^(\/\w+)\s*([\s\S]*)$/);
    if (slash && findCommand(slash[1])) {
      input.value = ''; files = []; drawFiles(); input.style.height = 'auto';
      busy = true;
      await runCommand(slash[1], { text: slash[2], files: sent });
      busy = false;
      return;
    }
    busy = true;
    addMessage({ id: uid('m'), role: 'user', text: text || 'Turn this into tasks.', files: sent.map((f) => f.name) });
    input.value = ''; files = []; drawFiles(); input.style.height = 'auto';
    draw();
    await ask(text || 'Turn this into tasks.', sent);
    busy = false;
    input.focus();
  }

  const drawChips = () => chips.replaceChildren(...suggestionsFor(state.ui.view).map((label) => el('button', {
    class: 'chip-sugg', type: 'button',
    onClick: () => {
      const cmd = CHIP_COMMANDS[label];
      if (cmd) runCommand(cmd, {});
      else { input.value = label; input.focus(); }
    },
  }, label)));
  drawChips();
  refreshChips = drawChips;

  box.append(input, el('div', { class: 'row' },
    el('button', { class: 'iconbtn lg', type: 'button', 'aria-label': 'Attach a file', title: 'Attach a PDF, image or text file', onClick: () => picker.click() }, icon('paperclip')),
    picker,
    slashBtn,
    el('span', { class: 'ai-hint' }, 'Type / for actions'),
    el('button', { class: 'btn accent-fill', type: 'button', onClick: send }, 'Send')));
  wrap.append(chips, fileChips, box);
  setTimeout(() => input?.focus(), 30);
  return wrap;
}

const base64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1] || '');
  r.onerror = () => reject(r.error);
  r.readAsDataURL(file);
});

/* ============================ reports ============================ */
function renderReport(report) {
  const host = el('div', { class: 'report' });
  const { kind, data } = report;
  if (kind === 'brief') briefReport(host, data);
  if (kind === 'review') reviewReport(host, data.res, data.project);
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

function reviewReport(host, res, project) {
  host.append(el('div', { class: 'score' },
    ring(res.score, 62),
    el('div', { class: 'grow' },
      el('div', { class: 'score-title' }, project ? project.name : 'All open work'),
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
  const card = el('div', { class: 'card2' },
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
  if (f.fix) foot.append(el('button', {
    class: 'btn sm assist', onClick: () => {
      const r = applyFix(f.fix);
      if (r.ui === 'decompose') return runCommand('/breakdown', { taskId: r.payload.taskId });
      if (r.ui === 'schedule') return runCommand('/timeblock', { projectId: project?.id });
      if (r.ui === 'openTask') return openDetail(r.payload.taskId);
      if (r.ui === 'rewrite') return rewriteModal(r.payload.items);
      if (r.ui === 'triage') return triageModal(r.payload);
      if (r.ui === 'review') return staleModal(r.payload.taskIds);
      if (r.message) toastUndo(r.message);
    },
  }, icon('zap'), f.fix.label));
  foot.append(el('button', { class: 'btn sm ghost', onClick: () => { card.style.opacity = '.4'; card.querySelectorAll('button').forEach((b) => { b.disabled = true; }); } }, 'Dismiss'));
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
        t.due?.date ? el('span', { class: t.due.date < today() ? 'critical' : '' }, fmtDate(t.due.date)) : null,
        t.duration ? el('span', {}, fmtDur(t.duration)) : null,
        el('span', {}, getProject(t.projectId)?.name || ''))));
}

/* ---- picking a task when a command needs one ---- */
function taskPicker(onPick) {
  const wrap = el('div', { class: 'mt-8' });
  const search = el('input', { class: 'inp', placeholder: 'Search tasks', 'aria-label': 'Search tasks' });
  search.addEventListener('keydown', (e) => e.stopPropagation());
  const list = el('div', { class: 'mt-8' });
  const drawList = () => {
    const q = search.value.toLowerCase();
    const pool = state.tasks.filter((t) => !t.completed && (!q || t.content.toLowerCase().includes(q)));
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
