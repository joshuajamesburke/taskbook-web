/* ---------------------------------------------------------------
   shortcuts.js — global keyboard handling.
   --------------------------------------------------------------- */
import { count } from '../metrics.js';
import { el, icon, today, addDays } from '../util.js';
import { state, getTask, updateTask, snapshot, emit, flush, undo } from '../store.js';
import { completeTask, removeTask } from './task.js';
import { flip } from './motion.js';
import { modal, toast, toastUndo, hasModal } from './shell.js';
import { openQuickAdd, openCmdK } from './cmdk.js';
import { openDetail, closeDetail } from './detail.js';
import { openAI, closeAI } from './aipanel.js';
import { datePickerMenu, labelMenu } from './pickers.js';
import { toggleSidebar } from './views.js';

const KEYS = [
  ['Global', [
    ['Q', 'Quick add task'],
    ['⌘K / Ctrl+K', 'Command palette & search'],
    ['/', 'Search'],
    ['A', 'Open the assistant'],
    ['M', 'Toggle sidebar'],
    ['?', 'This list'],
    ['⌘Z', 'Undo'],
    ['Esc', 'Close panel / menu'],
  ]],
  ['Navigate', [
    ['G then T', 'Today'], ['G then I', 'Inbox'], ['G then U', 'Upcoming'], ['G then N', 'Incoming'],
    ['G then P', 'Planner'], ['G then S', 'Insights'], ['G then C', 'Completed'],
    ['↑ / ↓ / J / K', 'Move between tasks'], ['Enter', 'Open the selected task'],
  ]],
  ['Selected task', [
    ['E', 'Complete / reopen'],
    ['T', 'Set due date'],
    ['P then 1–4', 'Set priority'],
    ['L', 'Labels'],
    ['B', 'Break into steps'],
    ['Z', 'Time-block it'],
    ['Backspace', 'Delete'],
    ['1', 'Postpone to tomorrow'],
  ]],
];

let chord = null, chordTimer = null;

export function installShortcuts() {
  document.addEventListener('keydown', (e) => {
    if (document.body.classList.contains('gated') || document.body.classList.contains('onboarding')) return;   // behind the gate or the guided start
    const tag = e.target.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || e.target.isContentEditable;

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCmdK(); return; }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !typing) {
      e.preventDefault();
      const label = flip(() => { const l = undo(); flush(); return l; });
      if (label) count('undo');
      toast(label ? `Undid: ${label}` : 'Nothing to undo');
      return;
    }
    if (typing || hasModal()) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const k = e.key;
    const sel = state.ui.selectedTask ? getTask(state.ui.selectedTask) : null;

    /* chords */
    if (chord === 'g') {
      clearChord();
      const map = { t: 'today', i: 'inbox', u: 'upcoming', n: 'incoming', p: 'planner', s: 'stats', c: 'completed' };
      const v = map[k.toLowerCase()];
      if (v) { e.preventDefault(); state.ui.view = { type: v }; state.ui.selectedTask = null; emit(); }
      return;
    }
    if (chord === 'p') {
      clearChord();
      if (/^[1-4]$/.test(k) && sel) { e.preventDefault(); snapshot('change priority'); updateTask(sel.id, { priority: +k }); }
      return;
    }

    switch (k) {
      case 'q': case 'Q': e.preventDefault(); openQuickAdd(currentContext()); return;
      case '/': e.preventDefault(); openCmdK(); return;
      case 'a': case 'A': e.preventDefault(); openAI(state.ui.view.type === 'project' ? 'critique' : 'ask', state.ui.view.type === 'project' ? { projectId: state.ui.view.id } : {}); return;
      case 'm': case 'M': e.preventDefault(); toggleSidebar(); return;
      case '?': e.preventDefault(); showShortcuts(); return;
      case 'g': case 'G': setChord('g'); return;
      case 'Escape': {
        if (state.ui.aiPanel) { closeAI(); return; }
        if (state.ui.selectedTask) { closeDetail(); return; }
        return;
      }
      case 'ArrowDown': case 'j': e.preventDefault(); moveSelection(1); return;
      case 'ArrowUp': case 'k': e.preventDefault(); moveSelection(-1); return;
      case 'Enter': if (sel) { e.preventDefault(); openDetail(sel.id); } return;
    }

    if (!sel) return;
    switch (k) {
      case 'e': case 'E': e.preventDefault(); completeTask(sel.id, { advance: true }); return;
      case 't': case 'T': e.preventDefault(); { const n = document.querySelector(`.task[data-id="${sel.id}"] .due`) || document.querySelector(`.task[data-id="${sel.id}"]`); datePickerMenu(n, sel.due, (d) => { snapshot('change date'); updateTask(sel.id, { due: d }); }); } return;
      case 'p': case 'P': setChord('p'); return;
      case 'l': case 'L': e.preventDefault(); labelMenu(document.querySelector(`.task[data-id="${sel.id}"]`) || document.body, sel.labels, (ls) => { snapshot('change labels'); updateTask(sel.id, { labels: ls }); }); return;
      case 'b': case 'B': e.preventDefault(); openAI('decompose', { taskId: sel.id }); return;
      case 'z': case 'Z': e.preventDefault(); openAI('schedule', { taskIds: [sel.id] }); return;
      case '1': e.preventDefault(); snapshot('postpone'); flip(() => { updateTask(sel.id, { due: { ...(sel.due || {}), date: addDays(sel.due?.date || today(), 1) } }); flush(); }); toastUndo('Moved to tomorrow'); return;
      case 'Backspace': case 'Delete': e.preventDefault(); removeTask(sel.id, { advance: true }); toastUndo('Deleted'); return;
    }
  });
  // A shortcut that did something. Fields and menus handle their own keys with focus on them, so only presses with
  // nothing focused are counted, which is what a shortcut is.
  document.addEventListener('keydown', (e) => { if (e.defaultPrevented && e.target === document.body) count('shortcut'); });
}

function setChord(c) { chord = c; clearTimeout(chordTimer); chordTimer = setTimeout(() => { chord = null; }, 1400); }
function clearChord() { chord = null; clearTimeout(chordTimer); }

function currentContext() {
  const v = state.ui.view;
  if (v.type === 'project') return { projectId: v.id };
  if (v.type === 'today') return { due: { date: today() } };
  return {};
}

function moveSelection(dir) {
  const rows = [...document.querySelectorAll('.task[data-id]')];
  if (!rows.length) return;
  const cur = rows.findIndex((r) => r.dataset.id === state.ui.selectedTask);
  const next = rows[Math.max(0, Math.min(rows.length - 1, cur + dir))] || rows[0];
  state.ui.selectedTask = next.dataset.id;
  next.scrollIntoView({ block: 'nearest' });
  emit();
}

export function showShortcuts() {
  const body = el('div', { class: 'shortcut-grid' });
  for (const [group, rows] of KEYS) {
    body.append(el('div', { class: 'shortcut-group' },
      el('h4', {}, group),
      ...rows.map(([key, label]) => el('div', { class: 'shortcut-row' },
        el('span', {}, label),
        el('span', { class: 'kbd' }, key)))));
  }
  modal({ title: 'Keyboard shortcuts', icon: 'compass', wide: true, body, footer: false });
}
