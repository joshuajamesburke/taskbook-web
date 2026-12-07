/* ---------------------------------------------------------------
   pickers.js — dropdown pickers shared by the composer, task rows
   and the detail panel.
   --------------------------------------------------------------- */
import { el, icon, colorOf, fmtDate, fmtDur, today, addDays, parseYmd, DOW, MON, sortBy, pad, dateTone } from '../util.js';
import { state, getProject, addLabel, projectTree, inbox } from '../store.js';
import { menu, closeMenu } from './shell.js';
import { parseDatePhrase } from '../nlp.js';
import { parseRecurrence } from '../recur.js';

/* ---------------------------- dates ---------------------------- */
export function datePickerMenu(anchor, current, onPick) {
  const T = today();
  const nextMon = addDays(T, ((1 - parseYmd(T).getDay() + 7) % 7) || 7);
  const nextWknd = addDays(T, ((6 - parseYmd(T).getDay() + 7) % 7) || 7);

  const input = el('input', { class: 'inp menu-input', placeholder: 'next tuesday, in 3 days, every monday' });
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const v = input.value.trim();
    const rec = parseRecurrence(v);
    if (rec) { onPick({ ...(current || {}), date: current?.date || T, recurring: v, rule: rec }); closeMenu(); return; }
    const d = parseDatePhrase(v);
    if (d) { onPick({ ...(current || {}), ...d }); closeMenu(); }
    else input.style.borderColor = 'var(--danger)';
  });
  input.addEventListener('input', () => { input.style.borderColor = ''; });

  const cal = miniCalendar(current?.date || T, (date) => { onPick({ ...(current || {}), date }); closeMenu(); });

  const timeRow = el('div', { class: 'menu-row' },
    icon('clock'),
    el('input', {
      class: 'inp inp-sm', type: 'time', value: current?.time || '',
      onChange: (e) => onPick({ ...(current || {}), date: current?.date || T, time: e.target.value || null }),
    }));

  return menu(anchor, [
    { node: input },
    { label: 'Today', icon: 'calendar', tone: 'today', right: DOW[parseYmd(T).getDay()], onClick: () => onPick({ ...(current || {}), date: T }) },
    { label: 'Tomorrow', icon: 'chevronRight', tone: 'tomorrow', right: DOW[parseYmd(addDays(T, 1)).getDay()], onClick: () => onPick({ ...(current || {}), date: addDays(T, 1) }) },
    { label: 'This weekend', icon: 'coffee', tone: dateTone(nextWknd), right: fmtDate(nextWknd, { weekday: false }), onClick: () => onPick({ ...(current || {}), date: nextWknd }) },
    { label: 'Next week', icon: 'calendarDays', tone: dateTone(nextMon), right: fmtDate(nextMon, { weekday: false }), onClick: () => onPick({ ...(current || {}), date: nextMon }) },
    { sep: true },
    { node: cal },
    { node: timeRow },
    { sep: true },
    { label: current?.recurring ? `Repeat: ${current.recurring}` : 'Repeat…', icon: 'repeat', onClick: (e) => recurrenceMenu(anchor, current, onPick) },
    current?.date ? { label: 'Remove date', icon: 'x', danger: true, onClick: () => onPick(null) } : null,
  ]);
}

export function miniCalendar(anchorDate, onPick) {
  let cursor = parseYmd(anchorDate || today());
  const wrap = el('div', { class: 'minical' });
  const draw = () => {
    const y = cursor.getFullYear(), m = cursor.getMonth();
    const first = new Date(y, m, 1);
    const ws = state.settings.weekStart;
    const lead = (first.getDay() - ws + 7) % 7;
    const days = new Date(y, m + 1, 0).getDate();
    const grid = el('div', { class: 'minical-grid' });
    for (let i = 0; i < 7; i++) grid.append(el('div', { class: 'minical-dow' }, DOW[(i + ws) % 7][0]));
    for (let i = 0; i < lead; i++) grid.append(el('div'));
    for (let d = 1; d <= days; d++) {
      const key = `${y}-${pad(m + 1)}-${pad(d)}`;
      const isToday = key === today(), sel = key === anchorDate;
      grid.append(el('button', {
        class: 'minical-day' + (sel ? ' sel' : '') + (isToday ? ' today' : ''),
        onClick: () => onPick(key),
      }, String(d)));
    }
    wrap.replaceChildren(
      el('div', { class: 'minical-head' },
        el('button', { class: 'iconbtn sm', onClick: (e) => { e.stopPropagation(); cursor = new Date(y, m - 1, 1); draw(); } }, icon('chevronLeft')),
        el('span', { class: 'minical-title' }, `${MON[m]} ${y}`),
        el('button', { class: 'iconbtn sm', onClick: (e) => { e.stopPropagation(); cursor = new Date(y, m + 1, 1); draw(); } }, icon('chevronRight'))),
      grid);
  };
  draw();
  return wrap;
}

export function recurrenceMenu(anchor, current, onPick) {
  const set = (phrase) => { const rule = parseRecurrence(phrase); onPick({ ...(current || {}), date: current?.date || today(), recurring: phrase, rule }); };
  const custom = el('input', { class: 'inp menu-input', placeholder: 'every other tuesday', });
  custom.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const r = parseRecurrence(custom.value.trim());
    if (r) { set(custom.value.trim()); closeMenu(); } else custom.style.borderColor = 'var(--danger)';
  });
  return menu(anchor, [
    { header: 'Repeat' },
    { label: 'Every day', icon: 'repeat', onClick: () => set('every day') },
    { label: 'Every weekday', icon: 'repeat', onClick: () => set('every weekday') },
    { label: 'Every week', icon: 'repeat', right: DOW[parseYmd(current?.date || today()).getDay()], onClick: () => set('every week') },
    { label: 'Every 2 weeks', icon: 'repeat', onClick: () => set('every 2 weeks') },
    { label: 'Every month', icon: 'repeat', onClick: () => set('every month') },
    { label: 'Every year', icon: 'repeat', onClick: () => set('every year') },
    { sep: true },
    { node: custom },
    current?.recurring ? { sep: true } : null,
    current?.recurring ? { label: 'Stop repeating', icon: 'x', danger: true, onClick: () => onPick({ ...current, recurring: null, rule: null }) } : null,
  ]);
}

/* ---------------------------- priority ---------------------------- */
export function priorityMenu(anchor, current, onPick) {
  return menu(anchor, [1, 2, 3, 4].map((p) => ({
    label: `Priority ${p}`, checked: current === p,
    node: el('div', {
      class: 'mi', onClick: () => { closeMenu(); onPick(p); },
    }, icon('flag'), el('span', { style: { color: p < 4 ? `var(--p${p})` : 'var(--text-2)' } }, `Priority ${p}`),
      current === p ? icon('check', 'r') : el('span', { class: 'r' }, p === 1 ? 'urgent' : p === 4 ? 'none' : '')),
  })));
}

/* ---------------------------- labels ---------------------------- */
export function labelMenu(anchor, current = [], onPick) {
  const sel = new Set(current);
  const search = el('input', { class: 'inp menu-input', placeholder: 'Search or create label', });
  const list = el('div');
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const items = state.labels.filter((l) => !q || l.name.toLowerCase().includes(q));
    list.replaceChildren(...items.map((l) => el('div', {
      class: 'mi', onClick: (e) => { e.stopPropagation(); sel.has(l.name) ? sel.delete(l.name) : sel.add(l.name); onPick([...sel]); draw(); },
    }, el('span', { class: 'dot', style: { background: colorOf(l.color) } }), el('span', {}, l.name),
      sel.has(l.name) ? icon('check', 'r') : null)));
    if (q && !state.labels.some((l) => l.name.toLowerCase() === q)) {
      list.append(el('div', { class: 'mi', onClick: (e) => { e.stopPropagation(); addLabel(search.value.trim()); sel.add(search.value.trim()); onPick([...sel]); search.value = ''; draw(); } },
        icon('plus'), el('span', {}, `Create “${search.value.trim()}”`)));
    }
  };
  search.addEventListener('input', draw);
  search.addEventListener('keydown', (e) => e.stopPropagation());
  draw();
  const m = menu(anchor, [{ node: search }, { node: list }]);
  setTimeout(() => search.focus(), 30);
  return m;
}

/* ---------------------------- projects ---------------------------- */
export function projectMenu(anchor, currentId, onPick, { withSections = true } = {}) {
  const items = [];
  const ib = inbox();
  if (ib) items.push({ label: ib.name, dot: ib.color, checked: currentId === ib.id, onClick: () => onPick(ib.id, null) });
  const walk = (pid, depth) => {
    for (const p of projectTree(pid)) {
      items.push({
        node: el('div', { class: 'mi', style: { paddingLeft: 8 + depth * 16 + 'px' }, onClick: () => { closeMenu(); onPick(p.id, null); } },
          el('span', { class: 'dot', style: { background: colorOf(p.color) } }), el('span', {}, p.name),
          currentId === p.id ? icon('check', 'r') : null),
      });
      if (withSections) for (const s of sortBy(state.sections.filter((x) => x.projectId === p.id), (x) => x.order)) {
        items.push({ node: el('div', { class: 'mi sub', style: { paddingLeft: 24 + depth * 16 + 'px' }, onClick: () => { closeMenu(); onPick(p.id, s.id); } }, icon('layers'), el('span', {}, s.name)) });
      }
      walk(p.id, depth + 1);
    }
  };
  walk(null, 0);
  return menu(anchor, [{ header: 'Move to' }, ...items]);
}

/* ---------------------------- duration ---------------------------- */
export function durationMenu(anchor, current, onPick) {
  const opts = [10, 15, 25, 30, 45, 60, 90, 120, 180, 240];
  const custom = el('input', { class: 'inp menu-input', placeholder: '75, or 1h30', });
  custom.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key !== 'Enter') return;
    const v = custom.value.trim();
    const h = v.match(/^(\d+(?:\.\d+)?)\s*h(?:\s*(\d+))?/i);
    const mins = h ? Math.round(parseFloat(h[1]) * 60) + (+(h[2] || 0)) : parseInt(v, 10);
    if (mins > 0) { onPick(mins); closeMenu(); }
  });
  return menu(anchor, [
    { header: 'Estimate' },
    ...opts.map((m) => ({ label: fmtDur(m), icon: 'clock', checked: current === m, onClick: () => onPick(m) })),
    { sep: true }, { node: custom },
    current ? { label: 'Clear estimate', icon: 'x', danger: true, onClick: () => onPick(null) } : null,
  ]);
}

/* ---------------------------- energy ---------------------------- */
export function energyMenu(anchor, current, onPick) {
  const opts = [
    ['deep', 'Deep focus', 'Scheduled into your morning peak', 'brain'],
    ['light', 'Light / admin', 'Fills the low-energy afternoon', 'coffee'],
    ['social', 'Social', 'Placed in the middle of the day', 'user'],
  ];
  return menu(anchor, [
    { header: 'Energy type' },
    ...opts.map(([v, label, hint, ic]) => ({ label, icon: ic, right: current === v ? '✓' : '', onClick: () => onPick(v) })),
    current ? { sep: true } : null,
    current ? { label: 'Clear', icon: 'x', onClick: () => onPick(null) } : null,
  ]);
}

/* ---------------------------- dependencies ---------------------------- */
export function dependencyMenu(anchor, task, onPick) {
  const search = el('input', { class: 'inp menu-input', placeholder: 'Search tasks this waits on', });
  const list = el('div', { class: 'menu-scroll' });
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const cur = new Set(task.dependsOn || []);
    const pool = state.tasks.filter((t) => t.id !== task.id && !t.completed && (!q || t.content.toLowerCase().includes(q))).slice(0, 40);
    list.replaceChildren(...pool.map((t) => el('div', {
      class: 'mi', onClick: (e) => { e.stopPropagation(); cur.has(t.id) ? cur.delete(t.id) : cur.add(t.id); onPick([...cur]); draw(); },
    }, el('span', { class: 'dot', style: { background: colorOf(getProject(t.projectId)?.color) } }),
      el('span', { class: 'ellipsis' }, t.content),
      cur.has(t.id) ? icon('check', 'r') : null)));
    if (!pool.length) list.append(el('div', { class: 'hd' }, 'No matching tasks'));
  };
  search.addEventListener('input', draw);
  search.addEventListener('keydown', (e) => e.stopPropagation());
  draw();
  const m = menu(anchor, [{ header: 'Waits on' }, { node: search }, { node: list }]);
  setTimeout(() => search.focus(), 30);
  return m;
}
