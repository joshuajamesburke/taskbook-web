/* ---------------------------------------------------------------
   cmdk.js — command palette (⌘K) and the quick-add modal (Q).
   --------------------------------------------------------------- */
import { count } from '../metrics.js';
import { el, clear, icon, colorOf, fuzzy, sortBy, fmtDate, today } from '../util.js';
import { state, getProject, inbox, save, emit } from '../store.js';
import { composer } from './composer.js';
/* removed: unused import from './shell.js' */
import { openDetail } from './detail.js';
import { leave } from './motion.js';
import { openAI } from './aipanel.js';
import { projectModal, filterModal } from './sidebar.js';

/* ---------------------------- quick add ---------------------------- */
export function openQuickAdd(ctx = {}) {
  count('quickadd_open');
  const opener = document.activeElement;
  const ov = el('div', { class: 'overlay' });
  const box = el('div', { class: 'cmdk quickadd', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Quick add task' });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    c.destroy?.(); leave(ov, { ms: 160 }); leave(box, { ms: 160 });
    document.removeEventListener('keydown', esc, true);
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  };
  const esc = (e) => { if (e.key === 'Escape') { close(); e.stopPropagation(); } };
  const c = composer({ ...ctx, voice: true, onDone: (t, keep) => { if (!keep) close(); }, onCancel: close });
  box.append(c);
  ov.addEventListener('click', close);
  document.addEventListener('keydown', esc, true);
  document.body.append(ov, box);
}

/* -------------------------- command palette -------------------------- */
export function openCmdK(initial = '') {
  count('cmdk_open');
  const opener = document.activeElement;
  const ov = el('div', { class: 'overlay' });
  const box = el('div', { class: 'cmdk', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Command palette' });
  const input = el('input', { placeholder: 'Search tasks, projects, or type a command…', value: initial, spellcheck: 'false' });
  const res = el('div', { class: 'res' });
  box.append(input, res);
  ov.addEventListener('click', close);
  document.body.append(ov, box);

  let items = [], index = 0;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    leave(ov, { ms: 160 }); leave(box, { ms: 160 });
    document.removeEventListener('keydown', key, true);
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  }
  function key(e) {
    if (e.key === 'Escape') { close(); e.stopPropagation(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); index = Math.min(items.length - 1, index + 1); draw(); scrollTo(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); index = Math.max(0, index - 1); draw(); scrollTo(); }
    if (e.key === 'Enter') { e.preventDefault(); items[index]?.run(); }
  }
  const scrollTo = () => res.children[index]?.scrollIntoView?.({ block: 'nearest' });
  document.addEventListener('keydown', key, true);

  const go = (view) => () => { state.ui.view = view; state.ui.selectedTask = null; emit(); close(); };

  function build(q) {
    const out = [];
    const push = (group, label, sub, run, ic, dot) => out.push({ group, label, sub, run, icon: ic, dot });

    const commands = [
      ['Go to Today', 'view', go({ type: 'today' }), 'calendar'],
      ['Go to Inbox', 'view', go({ type: 'inbox' }), 'inbox'],
      ['Go to Upcoming', 'view', go({ type: 'upcoming' }), 'calendarDays'],
      ['Go to Incoming', 'view', go({ type: 'incoming' }), 'incoming'],
      ['Go to Planner', 'view', go({ type: 'planner' }), 'compass'],
      ['Go to Insights', 'view', go({ type: 'stats' }), 'trending'],
      ['Go to Completed', 'view', go({ type: 'completed' }), 'check'],
      ['Add task', 'action', () => { close(); openQuickAdd(); }, 'plus'],
      ['New project', 'action', () => { close(); projectModal(); }, 'hash'],
      ['New filter', 'action', () => { close(); filterModal(); }, 'filter'],
      ['Daily brief', 'assistant', () => { close(); openAI('brief'); }, 'sun'],
      ['Review a plan for flaws', 'assistant', () => { close(); openAI('critique', state.ui.view.type === 'project' ? { projectId: state.ui.view.id } : {}); }, 'shield'],
      ['Break a task into steps', 'assistant', () => { close(); openAI('decompose', {}); }, 'split'],
      ['Auto time-block my work', 'assistant', () => { close(); openAI('schedule', {}); }, 'zap'],
      ['Extract tasks from notes', 'assistant', () => { close(); openAI('extract', {}); }, 'file'],
      ['Weekly review', 'assistant', () => { close(); openAI('review'); }, 'award'],
      ['Toggle theme', 'action', () => { const t = state.settings.theme === 'dark' ? 'light' : 'dark'; state.settings.theme = t; document.documentElement.dataset.theme = t; save(); close(); }, 'moon'],
      ['Settings', 'action', () => { close(); import('./settings.js').then((m) => m.openSettings()); }, 'settings'],
      ['Keyboard shortcuts', 'action', () => { close(); import('./shortcuts.js').then((m) => m.showShortcuts()); }, 'compass'],
    ];
    for (const [label, group, run, ic] of commands) push(group === 'view' ? 'Navigate' : group === 'assistant' ? 'Assistant' : 'Commands', label, '', run, ic);

    for (const p of state.projects.filter((x) => !x.archived)) push('Projects', p.name, p.deadline ? 'deadline ' + fmtDate(p.deadline) : '', go({ type: 'project', id: p.id }), null, p.color);
    for (const l of state.labels) push('Labels', '@' + l.name, '', go({ type: 'label', id: l.name }), 'tag', l.color);
    for (const f of state.filters) push('Filters', f.name, f.query, go({ type: 'filter', id: f.id }), 'filter', f.color);

    if (q.trim()) {
      for (const t of state.tasks) {
        push('Tasks', t.content, [getProject(t.projectId)?.name, t.due?.date ? fmtDate(t.due.date) : null].filter(Boolean).join(' · '),
          () => { close(); openDetail(t.id); }, t.completed ? 'check' : null, t.priority < 4 ? `var(--p${t.priority})` : null);
      }
    }

    if (!q.trim()) return out.filter((x) => ['Navigate', 'Assistant', 'Commands'].includes(x.group)).slice(0, 14);
    return sortBy(out.map((x) => ({ ...x, score: Math.max(fuzzy(q, x.label) * 2, fuzzy(q, x.sub || '')) })).filter((x) => x.score > 0), (x) => -x.score).slice(0, 24);
  }

  function draw() {
    clear(res);
    let group = null;
    items.forEach((it, i) => {
      if (it.group !== group) { group = it.group; res.append(el('div', { class: 'grp' }, group)); }
      res.append(el('div', {
        class: 'r' + (i === index ? ' on' : ''),
        onMouseEnter: () => { index = i; draw(); },
        onClick: () => it.run(),
      },
        it.dot ? el('span', { class: 'dot', style: { background: colorOf(it.dot) } }) : icon(it.icon || 'chevronRight'),
        el('span', {}, it.label),
        it.sub ? el('span', { class: 'sub' }, it.sub) : null));
    });
    if (!items.length) res.append(el('div', { class: 'grp' }, 'No matches'));
  }
  const refresh = () => { items = build(input.value); index = 0; draw(); };
  input.addEventListener('input', refresh);
  refresh();
  setTimeout(() => input.focus(), 20);
}
