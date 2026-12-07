/* ---------------------------------------------------------------
   composer.js — quick-add box with live NLP parsing and inline
   autocomplete for #projects, @labels and /sections.
   --------------------------------------------------------------- */
import { count } from '../metrics.js';
import { el, $, icon, clamp, colorOf, fuzzy, sortBy, fmtDate, fmtDur, keep, dateTone } from '../util.js';
import { state, addTask, addProject, addSection, addLabel, getProject, getLabel, inbox, snapshot, flush } from '../store.js';
import { flip } from './motion.js';
import { voiceSupported, listen } from './voice.js';
import { parseQuickAdd, describeParse, onADay } from '../nlp.js';
import { toast } from './shell.js';
import { datePickerMenu, priorityMenu, labelMenu, projectMenu, durationMenu } from './pickers.js';

/**
 * @param {{projectId?,sectionId?,parentId?,due?,onDone?,onCancel?,autofocus?,stayOpen?,keepKey?}} ctx
 * stayOpen: Enter adds and keeps the box open for the next task (inline rows); in the
 * quick-add dialog Enter adds and closes, and ⌘Enter keeps it open.
 */
export function composer(ctx = {}) {
  const draft = {
    projectId: ctx.projectId || inbox()?.id, sectionId: ctx.sectionId || null,
    parentId: ctx.parentId || null, priority: 4, labels: [], due: ctx.due || null,
    duration: null, deadline: null, energy: null,
  };

  // A board column is too narrow for the example; elsewhere it teaches the quick-add syntax by showing it.
  const hint = ctx.where === 'board' ? 'Task name' : 'Task name, like “Draft brief tomorrow 2pm #Work for 90m”';
  const input = keep(el('textarea', { class: 'ci', rows: 1, placeholder: hint, spellcheck: 'false', 'aria-label': 'Task name' }), 'composer:' + (ctx.keepKey || 'quick'));
  const desc = el('textarea', { class: 'cd', rows: 1, placeholder: 'Description', hidden: true });
  const pills = el('div', { class: 'parsed' });
  const bar = el('div', { class: 'cbar' });
  const box = el('div', { class: 'composer' });

  let parsed = { content: '' };

  // scrollHeight is 0 until the box is in the document, which would otherwise collapse the field to nothing
  const autosize = (t) => {
    if (!t.isConnected) return;
    t.style.height = 'auto';
    t.style.height = Math.min(220, t.scrollHeight) + 'px';
  };

  function refresh() {
    parsed = parseQuickAdd(input.value, { projectId: draft.projectId, sectionId: draft.sectionId });
    // manual chips win over parsed ones where the user set them explicitly
    const eff = {
      ...parsed,
      projectId: parsed.projectId || draft.projectId,
      sectionId: parsed.sectionId ?? draft.sectionId,
      priority: parsed.priority !== 4 ? parsed.priority : draft.priority,
      due: onADay(parsed.due, draft.due?.date) || draft.due,
      duration: parsed.duration || draft.duration,
      deadline: parsed.deadline || draft.deadline,
      energy: parsed.energy || draft.energy,
      labels: [...new Set([...(parsed.labels || []), ...draft.labels])],
    };
    pills.replaceChildren(...describeParse(eff).map((p) => el('span', { class: 'pill ' + p.cls }, p.text)));
    // "… // notes" parses into a description — show it rather than hiding it
    if (parsed.description && desc.hidden) { desc.hidden = false; desc.value = parsed.description; autosize(desc); }
    renderBar(eff);
    autosize(input);
    return eff;
  }

  function renderBar(eff) {
    const proj = getProject(eff.projectId);
    bar.replaceChildren(
      chip(icon('calendar'), eff.due?.date ? fmtDate(eff.due.date) + (eff.due.time ? ' ' + eff.due.time : '') : 'Date',
        (e) => datePickerMenu(e.currentTarget, eff.due, (due) => { draft.due = due; refresh(); }), eff.due ? 'var(--ok)' : null, dateTone(eff.due?.date)),
      chip(icon('flag'), eff.priority < 4 ? 'P' + eff.priority : 'Priority',
        (e) => priorityMenu(e.currentTarget, eff.priority, (p) => { draft.priority = p; refresh(); }), eff.priority < 4 ? `var(--p${eff.priority})` : null),
      chip(icon('tag'), eff.labels.length ? eff.labels.map((l) => '@' + l).join(' ') : 'Labels',
        (e) => labelMenu(e.currentTarget, eff.labels, (ls) => { draft.labels = ls; refresh(); })),
      chip(icon('clock'), eff.duration ? fmtDur(eff.duration) : 'Estimate',
        (e) => durationMenu(e.currentTarget, eff.duration, (d) => { draft.duration = d; refresh(); })),
      el('span', { class: 'grow' }),
      chip(icon('hash'), proj ? proj.name : 'Project',
        (e) => projectMenu(e.currentTarget, eff.projectId, (pid, sid) => { draft.projectId = pid; draft.sectionId = sid ?? null; refresh(); }), proj ? colorOf(proj.color) : null),
    );
  }
  const chip = (ic, label, onClick, isSet, tone) => el('button', {
    class: 'btn sm ghost' + (isSet ? ' set' : ''), 'data-tone': tone, onClick,
  }, ic, el('span', {}, label));

  /* ---------------- autocomplete ---------------- */
  const ac = el('div', { class: 'ac', hidden: true });
  let acItems = [], acIndex = 0, acTrigger = null;

  function updateAutocomplete() {
    const pos = input.selectionStart;
    const before = input.value.slice(0, pos);
    const m = before.match(/(^|\s)([#@\/])([\w-]*)$/);
    if (!m) { ac.hidden = true; acTrigger = null; return; }
    const [, , sym, q] = m;
    acTrigger = { sym, q, start: pos - q.length - 1 };
    let pool = [];
    if (sym === '#') pool = state.projects.filter((p) => !p.archived).map((p) => ({ label: p.name, dot: p.color, value: p.name.replace(/\s/g, '-'), hint: p.inbox ? 'inbox' : '' }));
    else if (sym === '@') pool = state.labels.map((l) => ({ label: l.name, dot: l.color, value: l.name }));
    else pool = state.sections.filter((s) => !draft.projectId || s.projectId === draft.projectId).map((s) => ({ label: s.name, value: s.name.replace(/\s/g, '-'), hint: getProject(s.projectId)?.name || '' }));

    acItems = sortBy(pool.map((p) => ({ ...p, score: fuzzy(q, p.label) })).filter((p) => p.score > 0), (p) => -p.score).slice(0, 7);
    if (q.trim()) acItems.push({ label: `Create ${sym}${q}`, value: q, create: true, hint: 'new' });
    if (!acItems.length) { ac.hidden = true; return; }
    acIndex = 0;
    drawAC();
    ac.hidden = false;
    const r = input.getBoundingClientRect();
    ac.style.left = clamp(r.left, 8, innerWidth - 250) + 'px';
    ac.style.top = (r.bottom + 4) + 'px';
  }
  function drawAC() {
    ac.replaceChildren(...acItems.map((it, i) => el('div', {
      class: 'ac-item' + (i === acIndex ? ' on' : ''),
      onMouseEnter: () => { acIndex = i; drawAC(); },
      onMouseDown: (e) => { e.preventDefault(); pickAC(i); },
    },
      it.dot ? el('span', { class: 'dot', style: { background: colorOf(it.dot) } }) : icon(acTrigger.sym === '@' ? 'tag' : acTrigger.sym === '#' ? 'hash' : 'layers'),
      el('span', {}, it.label), it.hint ? el('span', { class: 'hint' }, it.hint) : null)));
  }
  function pickAC(i) {
    const it = acItems[i]; if (!it) return;
    if (it.create) {
      if (acTrigger.sym === '#') addProject({ name: it.value });
      else if (acTrigger.sym === '@') addLabel(it.value);
      else if (draft.projectId) addSection(draft.projectId, it.value);
    }
    const pos = input.selectionStart;
    const val = (it.value || it.label).includes(' ') ? `"${it.value || it.label}"` : (it.value || it.label);
    input.value = input.value.slice(0, acTrigger.start) + acTrigger.sym + val + ' ' + input.value.slice(pos);
    const caret = acTrigger.start + acTrigger.sym.length + val.length + 1;
    ac.hidden = true;
    input.focus(); input.setSelectionRange(caret, caret);
    refresh();
  }

  input.addEventListener('input', () => { refresh(); updateAutocomplete(); });
  input.addEventListener('click', updateAutocomplete);
  input.addEventListener('keydown', (e) => {
    if (!ac.hidden) {
      if (e.key === 'ArrowDown') { e.preventDefault(); acIndex = (acIndex + 1) % acItems.length; drawAC(); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); acIndex = (acIndex - 1 + acItems.length) % acItems.length; drawAC(); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickAC(acIndex); return; }
      if (e.key === 'Escape') { ac.hidden = true; e.stopPropagation(); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(!!ctx.stayOpen || e.metaKey || e.ctrlKey); }
    if (e.key === 'Escape') { e.stopPropagation(); cancel(); }
  });
  desc.addEventListener('input', () => autosize(desc));

  function submit(keepOpen) {
    const eff = refresh();
    if (!eff.content.trim()) { if (!keepOpen) cancel(); return; }
    snapshot('add task');
    // create referenced-but-missing project / section on the fly
    let pid = eff.projectId;
    if (eff._newProject) pid = addProject({ name: eff._newProject }).id;
    let sid = eff.sectionId;
    if (eff._newSection && pid) sid = addSection(pid, eff._newSection).id;
    eff.labels.forEach((l) => { if (!getLabel(l)) addLabel(l); });

    // the new row fades in where it lands and everything below it — this box included — glides down
    const t = flip(() => {
      const made = addTask({
        content: eff.content, description: desc.value.trim() || eff.description || '',
        projectId: pid, sectionId: sid, parentId: draft.parentId,
        priority: eff.priority, labels: eff.labels, due: eff.due, duration: eff.duration,
        deadline: eff.deadline, energy: eff.energy,
      });
      flush();
      return made;
    });
    count('add_manual');
    ctx.onDone?.(t, keepOpen);
    input.value = ''; desc.value = ''; desc.hidden = true;
    Object.assign(draft, { priority: 4, labels: [], duration: null, deadline: null, energy: null, due: ctx.due || null });
    refresh();
    if (keepOpen === false) cancel();
    input.focus();
  }
  const cancel = () => { dictation?.cancel(); ac.remove(); ctx.onCancel?.(); box.remove(); };

  // Quick add only: say the task instead of typing it. The words land in the field as they are heard, so the
  // parser fills in the date, time and project exactly as if they had been typed. Rambling several tasks at
  // once is Assist's job (the mic in its composer).
  let dictation = null;
  const micLabel = (on) => [icon(on ? 'stop' : 'mic'), el('span', { class: 'lbl' }, on ? 'Listening…' : 'Speak')];
  const mic = ctx.voice && voiceSupported() ? el('button', {
    class: 'btn sm cmic', type: 'button', title: 'Say the task', 'aria-label': 'Say the task',
    onClick: () => {
      if (dictation) { dictation.stop(); return; }
      const before = input.value.trim();
      const show = (text) => { input.value = text; input.dispatchEvent(new Event('input')); autosize(input); };
      mic.classList.add('on'); mic.replaceChildren(...micLabel(true));
      count('voice_quick');
      dictation = listen({
        onText: (heard, interim) => show([before, heard, interim].filter(Boolean).join(' ')),
        onEnd: (heard, error) => {
          dictation = null;
          mic.classList.remove('on'); mic.replaceChildren(...micLabel(false));
          show([before, heard].filter(Boolean).join(' '));
          input.focus();
          if (error) toast(error, { ms: 7000 });
        },
      });
    },
  }, ...micLabel(false)) : null;

  box.append(input, desc, pills, bar, el('div', { class: 'cfoot' },
    el('button', { class: 'btn sm cdesc', title: 'Description', 'aria-label': 'Description', onClick: () => { desc.hidden = !desc.hidden; if (!desc.hidden) desc.focus(); } }, icon('file'), el('span', { class: 'lbl' }, 'Description')),
    mic,
    el('span', { class: 'grow' }),
    el('button', { class: 'btn ghost sm', onClick: cancel }, 'Cancel'),
    el('button', { class: 'btn primary sm', onClick: () => submit(true) }, 'Add task'),
  ));
  document.body.append(ac);
  refresh();
  requestAnimationFrame(() => { autosize(input); if (!desc.hidden) autosize(desc); });   // size once the caller has mounted it
  if (ctx.autofocus !== false) setTimeout(() => input.focus(), 20);
  box.destroy = () => { dictation?.cancel(); ac.remove(); };
  return box;
}

/* The open inline composer outlives redraws. A list is rebuilt from scratch on
   every change — and adding a task is one — so the next render asks for this
   row again and gets the live composer back, draft, caret and pickers intact.
   That is what lets Enter add a task and leave you ready for the next one. */
let live = null;   // { key, node, close }

/** Closes the inline composer when the view changes, so it doesn't reappear stale. */
export function dropInlineComposer() { live?.node.destroy?.(); live = null; }

/** Inline "+ Add task" row that swaps itself for a composer. */
export function addRow(ctx = {}, label = 'Add task') {
  const key = [ctx.where || 'list', ctx.projectId || '', ctx.sectionId || '', ctx.parentId || '', ctx.due?.date || '', label].join('|');
  if (live?.key === key) return live.node;
  const row = el('button', { class: 'addrow', type: 'button', dataset: { flip: 'add:' + key } },
    el('span', { class: 'plus' }, icon('plus')), el('span', {}, label));
  row.addEventListener('click', () => {
    live?.close();                              // one inline composer at a time
    const c = composer({ ...ctx, stayOpen: true, keepKey: key, onDone: (t) => ctx.onDone?.(t), onCancel: () => close() });
    c.dataset.flip = 'add:' + key;
    const me = { key, node: c, close };
    live = me;
    row.replaceWith(c);
    function close() {
      if (live === me) live = null;
      c.destroy?.();
      if (!c.isConnected) return;
      const fresh = addRow(ctx, label);
      c.replaceWith(fresh);
      fresh.focus({ preventScroll: true });      // Escape leaves you where you were, not at the top of the page
    }
  });
  return row;
}
