/* ---------------------------------------------------------------
   calendar.js — day / week / month calendar with time blocks.
   Tasks can be dragged onto a slot to schedule them.
   --------------------------------------------------------------- */
import {
  el, icon, fmtDate, fmtDur, fmtTime, today, addDays, parseYmd, ymd, startOfWeek,
  hhmmToMin, minToHhmm, sortBy, sum, clamp, DOW, MON,
} from '../util.js';
import { state, getTask, updateTask, snapshot, emit, capacityForDay } from '../store.js';
import { taskRow } from './task.js';
import { dragItem, dropZone } from './drag.js';
import { openDetail } from './detail.js';
import { busyOn } from '../gcal.js';
/* removed: unused import from './composer.js' */
import { menu, toastUndo, bar } from './shell.js';
import { openAI } from './aipanel.js';
import { SPRING, rubber, reduced } from './motion.js';
/* removed: unused import from '../ai/engine.js' */

export function renderCalendar(host, opts = {}) {
  const mode = opts.mode || 'week';
  if (mode === 'month') return renderMonth(host, opts);
  return renderTimeGrid(host, opts, mode === 'day' ? 1 : 7);
}

/* ---------------------------- time grid ---------------------------- */
function renderTimeGrid(host, opts, days) {
  const anchor = state.ui.calAnchor || today();
  const start = days === 7 ? startOfWeek(anchor, state.settings.weekStart) : anchor;
  const dayList = Array.from({ length: days }, (_, i) => addDays(start, i));

  const page = el('div', { class: 'cal page wide' });
  host.append(page);

  /* header controls */
  page.append(el('div', { class: 'cal-toolbar' },
    el('button', { class: 'iconbtn', title: 'Previous', onClick: () => { state.ui.calAnchor = addDays(start, -days); emit(); } }, icon('chevronLeft')),
    el('button', { class: 'btn sm ghost', onClick: () => { state.ui.calAnchor = today(); emit(); } }, 'Today'),
    el('button', { class: 'iconbtn', title: 'Next', onClick: () => { state.ui.calAnchor = addDays(start, days); emit(); } }, icon('chevronRight')),
    el('h2', { class: 'cal-title' },
      days === 1 ? fmtDate(start) : `${MON[parseYmd(start).getMonth()]} ${parseYmd(start).getDate()} – ${fmtDate(dayList[days - 1], { weekday: false })}`),
    el('span', { class: 'grow' }),
    el('button', { class: 'btn sm assist', onClick: () => openAI('schedule', { days }) }, icon('assist'), 'Auto time-block'),
  ));

  /* unscheduled strip */
  const unsched = state.tasks.filter((t) => !t.completed && !(t.timeBlock || []).length && t.due?.date && dayList.includes(t.due.date) && !t.due.time);
  if (unsched.length) {
    page.append(el('div', { class: 'unsched' },
      el('span', { class: 'unsched-note' },
        `${unsched.length} due in this range with no time set — drag one onto the grid, or let the assistant place them all.`),
      ...unsched.map((t) => {
        const chip = el('button', { class: `chip draggable p${t.priority}`, dataset: { dragItem: t.id }, onClick: () => openDetail(t.id) },
          t.content.length > 34 ? t.content.slice(0, 33) + '…' : t.content,
          t.duration ? el('span', { class: 'muted' }, ' · ' + fmtDur(t.duration)) : null);
        dragItem(chip, t.id);
        return chip;
      })));
  }

  /* the grid */
  const wStart = Math.max(0, hhmmToMin(state.settings.workStart) - 120);
  const wEnd = Math.min(1440, hhmmToMin(state.settings.workEnd) + 180);
  const h0 = Math.floor(wStart / 60), h1 = Math.ceil(wEnd / 60);
  const ROW = 48;

  const grid = el('div', { class: 'cal-grid', style: { '--days': String(days) } });
  grid.append(el('div', { class: 'cal-hcell' }));
  for (const d of dayList) {
    const isToday = d === today();
    const load = sum(state.tasks.filter((t) => !t.completed).flatMap((t) => (t.timeBlock || []).filter((b) => b.start.slice(0, 10) === d).map((b) => hhmmToMin(b.end.slice(11)) - hhmmToMin(b.start.slice(11)))));
    const cap = capacityForDay(d);
    grid.append(el('div', { class: 'cal-hcell' + (isToday ? ' today' : '') },
      el('div', { class: 'dn' }, DOW[parseYmd(d).getDay()]),
      el('div', { class: 'dd' }, String(parseYmd(d).getDate())),
      cap ? el('div', { class: 'cal-bar' }, bar(Math.round((load / cap) * 100), load > cap ? 'danger' : load > cap * 0.8 ? 'warn' : 'ok')) : null,
      cap ? el('div', { class: 'cal-load' }, `${fmtDur(load) || '0m'} / ${fmtDur(cap)}`) : el('div', { class: 'cal-load' }, 'off')));
  }

  for (let h = h0; h < h1; h++) {
    grid.append(el('div', { class: 'cal-hour' }, h === 0 ? '' : `${((h % 12) || 12)}${h < 12 ? 'am' : 'pm'}`));
    for (const d of dayList) {
      const cell = el('div', { class: 'cal-cell', dataset: { day: d, hour: String(h) } });
      cell.addEventListener('click', () => quickBlock(d, h * 60));
      dropZone(cell, { drop: (id) => {
        const t = getTask(id); if (!t) return;
        snapshot('schedule task');
        const mins = t.duration || 60;
        updateTask(t.id, {
          due: { ...(t.due || {}), date: d, time: minToHhmm(h * 60) },
          timeBlock: [{ start: `${d}T${minToHhmm(h * 60)}`, end: `${d}T${minToHhmm(h * 60 + mins)}` }],
          duration: mins,
        });
        toastUndo(`Scheduled “${t.content.slice(0, 28)}” at ${fmtTime(minToHhmm(h * 60))}`);
      } });
      grid.append(cell);
    }
  }
  page.append(grid);

  /* overlay the blocks absolutely on top of each day column */
  const layers = [];                                   // { day, node } — filled below, read during drags
  const pxPerMin = (ROW + 1) / 60;
  /* Each layer sits over its column, measured. Measured once, a column that moved afterwards left its blocks behind:
     finishing the guided start opens Assist as the calendar first draws, and the page was still sliding over to make
     room, so a new user's Thursday showed under Saturday. So they are measured again whenever the grid's width changes. */
  const align = () => {
    const cells = [...grid.querySelectorAll('.cal-cell')];
    const gridRect = grid.getBoundingClientRect();
    layers.forEach(({ node }, di) => {
      const r = cells[di]?.getBoundingClientRect();
      if (r) Object.assign(node.style, { left: (r.left - gridRect.left) + 'px', top: (r.top - gridRect.top) + 'px', width: r.width + 'px' });
    });
  };
  const follow = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => { if (!grid.isConnected) { follow.disconnect(); return; } align(); })
    : null;
  // Blocks are positioned from measured cell geometry, so wait for layout. A
  // hidden or throttled tab may never service rAF, hence the timer alongside it.
  let placed = false;
  const placeBlocks = () => {
    if (placed || !grid.isConnected) return;
    placed = true;
    const cells = [...grid.querySelectorAll('.cal-cell')];
    if (!cells.length) return;
    const gridRect = grid.getBoundingClientRect();
    dayList.forEach((d, di) => {
      const first = cells[di];
      if (!first) return;
      const r0 = first.getBoundingClientRect();
      const layer = el('div', { style: { position: 'absolute', left: (r0.left - gridRect.left) + 'px', top: (r0.top - gridRect.top) + 'px', width: r0.width + 'px', height: (h1 - h0) * (ROW + 1) + 'px', pointerEvents: 'none' } });
      layers.push({ day: d, node: layer });
      // Time already taken in Google Calendar, behind everything else: it explains the scheduler's
      // gaps. Taskbook is told only that the time is busy — never what the event is.
      for (const [bs, be] of busyOn(d)) {
        if (be <= h0 * 60 || bs >= h1 * 60) continue;
        const top = Math.max(0, ((bs - h0 * 60) / 60) * (ROW + 1));
        const bottom = ((Math.min(be, h1 * 60) - h0 * 60) / 60) * (ROW + 1);
        const height = Math.max(8, bottom - top - 2);
        layer.append(el('div', {
          class: 'blk busy' + (height < 28 ? ' short' : ''),
          style: { top: top + 'px', height: height + 'px' },
          title: `Busy in Google Calendar · ${fmtTime(minToHhmm(bs))}–${fmtTime(minToHhmm(be))}`,
        }, el('div', { class: 'bt' }, 'Busy')));
      }
      for (const b of blocksFor(d)) {
        const s = hhmmToMin(b.start.slice(11)), e = hhmmToMin(b.end.slice(11));
        const top = ((s - h0 * 60) / 60) * (ROW + 1);
        const height = Math.max(15, ((e - s) / 60) * (ROW + 1) - 2);
        const t = b.task;
        const node = el('div', {
          class: `blk p${t.priority}` + (t.completed ? ' done' : '') + (b.ghost ? ' ghost' : '') + (height < 28 ? ' short' : ''),
          dataset: { blk: t.id + '|' + b.start },
          style: { top: top + 'px', height: height + 'px', pointerEvents: 'auto' },
          title: `${t.content}\n${fmtTime(b.start.slice(11))}–${fmtTime(b.end.slice(11))}`,
          onContextmenu: (ev) => { ev.preventDefault(); blockMenu(ev, t, b); },
        },
          el('div', { class: 'bt' }, t.content),
          height > 30 ? el('div', { class: 'bm' }, blockLabel(s, e, b)) : null);
        wireBlock(node, { b, t, day: d, h0, h1, pxPerMin, layers });
        layer.append(node);
      }
      if (d === today()) {
        const now = new Date().getHours() * 60 + new Date().getMinutes();
        if (now >= h0 * 60 && now <= h1 * 60) layer.append(el('div', { class: 'cal-now', style: { top: ((now - h0 * 60) / 60) * (ROW + 1) + 'px' } }));
      }
      grid.style.position = 'relative';
      grid.append(layer);
    });
    follow?.observe(grid);
    land(grid);
  };
  requestAnimationFrame(placeBlocks);
  setTimeout(placeBlocks, 50);

  /* undated list under the grid */
  const undated = state.tasks.filter((t) => !t.completed && !t.due?.date && !t.parentId);
  if (undated.length) {
    page.append(el('div', { class: 'sec' },
      el('div', { class: 'sec-head' }, icon('inbox'), el('span', {}, 'Unscheduled'), el('span', { class: 'ct' }, String(undated.length)),
        el('span', { class: 'spacer' }),
        el('button', { class: 'btn sm assist', onClick: () => openAI('schedule', { taskIds: undated.map((t) => t.id) }) }, icon('assist'), 'Fit these in')),
      ...sortBy(undated, (t) => t.priority).slice(0, 12).map((t) => taskRow(t))));
  }
}

/* After a drop the grid is rebuilt from the store, so the block that lands is a
   new node. It starts where the pointer let go of the old one and settles into
   its slot with a little give — it was thrown there, so it may overshoot. */
let landing = null;   // { key, rect, at }
function land(grid) {
  const l = landing;
  landing = null;
  if (!l || performance.now() - l.at > 1500 || reduced()) return;
  const n = grid.querySelector(`[data-blk="${CSS.escape(l.key)}"]`);
  if (!n) return;
  const r = n.getBoundingClientRect(), f = l.rect;
  n.animate([
    { transform: `translate(${f.left - r.left}px, ${f.top - r.top}px)`, height: f.height + 'px' },
    { transform: 'translate(0, 0)', height: r.height + 'px' },
  ], SPRING.land);
}

/* ------------------------- drag to move / resize ------------------------- */
const SNAP = 15;          // minutes
const MIN_LEN = 15;       // shortest block a resize can produce
const THRESHOLD = 4;      // px of travel before a press becomes a drag

const snap = (m) => Math.round(m / SNAP) * SNAP;
const blockLabel = (s, e, b) => `${fmtTime(minToHhmm(s))}–${fmtTime(minToHhmm(e))} · ${fmtDur(e - s)}${b?.sessions > 1 ? ` (${b.session}/${b.sessions})` : ''}`;

/**
 * Pointer-driven editing for one calendar block. Press and drag the body to
 * move it (across days too); drag the top or bottom edge to resize. The block
 * follows the pointer 1:1 and gives way softly past the edges of the day; the
 * label shows the 15-minute slot it will land in, and it settles there on
 * release. Escape glides it home. Text selection is off for the whole gesture.
 * A press that never travels past THRESHOLD is still a click and opens the task.
 */
function wireBlock(node, { b, t, day, h0, h1, pxPerMin, layers }) {
  const s0 = hhmmToMin(b.start.slice(11)), e0 = hhmmToMin(b.end.slice(11));
  const lo = h0 * 60, hi = h1 * 60;
  node.append(
    el('div', { class: 'blk-h top', title: 'Drag to change start' }),
    el('div', { class: 'blk-h bot', title: 'Drag to change end' }));

  let drag = null, justDragged = false;

  // where the block is drawn (wherever the pointer is) and the slot it will land in
  // (what the label says) are kept apart, so tracking is smooth and the outcome is exact
  const paint = (s, e, shiftX = 0, ls = s, le = e) => {
    node.style.transform = shiftX ? `translateX(${shiftX}px)` : '';
    node.style.top = (s - lo) * pxPerMin + 'px';
    node.style.height = Math.max(15, (e - s) * pxPerMin - 2) + 'px';
    let label = node.querySelector('.bm');
    if (!label) { label = el('div', { class: 'bm' }); node.append(label); }
    label.textContent = blockLabel(ls, le, b);
  };

  const finish = (commit) => {
    if (!drag) return;
    const d = drag; drag = null;
    window.removeEventListener('keydown', onKey, true);
    try { node.releasePointerCapture(d.id); } catch { /* already released */ }
    node.classList.remove('dragging');
    document.body.classList.remove('cal-drag', 'cal-drag-move', 'cal-drag-resize');
    if (!d.started) return;
    justDragged = true;
    const changed = d.day !== day || d.s !== s0 || d.e !== e0;
    if (commit && changed) {                                         // store emit re-renders the grid
      landing = { key: `${t.id}|${d.day}T${minToHhmm(d.s)}`, rect: node.getBoundingClientRect(), at: performance.now() };
      commitBlock(t, b, d);
      return;
    }
    // cancelled or no-op: glide back to where it came from
    const from = { top: node.style.top, height: node.style.height, transform: node.style.transform || 'none' };
    paint(s0, e0);
    if (!node.classList.contains('short') && e0 - s0 < 30) node.querySelector('.bm')?.remove();
    if (!reduced()) node.animate([from, { top: node.style.top, height: node.style.height, transform: 'none' }], SPRING.land);
  };
  const onKey = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(false); } };

  node.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    ev.preventDefault();                                             // no text selection, no native drag
    const mode = ev.target.closest('.blk-h.top') ? 'top' : ev.target.closest('.blk-h.bot') ? 'bottom' : 'move';
    drag = { mode, id: ev.pointerId, x: ev.clientX, y: ev.clientY, started: false, day, s: s0, e: e0 };
    try { node.setPointerCapture(ev.pointerId); } catch { /* pointer already gone; moves still arrive on the node */ }
    window.addEventListener('keydown', onKey, true);
  });

  node.addEventListener('pointermove', (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const dy = ev.clientY - drag.y;
    if (!drag.started) {
      if (Math.hypot(ev.clientX - drag.x, dy) < THRESHOLD) return;
      drag.started = true;
      node.classList.add('dragging');
      document.body.classList.add('cal-drag', drag.mode === 'move' ? 'cal-drag-move' : 'cal-drag-resize');
    }
    const dMin = dy / pxPerMin;
    if (drag.mode === 'move') {
      const len = e0 - s0, raw = s0 + dMin, top = Math.max(lo, hi - len);
      drag.s = clamp(snap(raw), lo, top);
      drag.e = drag.s + len;
      // follow the pointer into another day column; the column under it decides the day. The
      // node stays in its own layer and is shifted visually: moving it in the DOM would drop the capture.
      const target = layers.find((l) => { const r = l.node.getBoundingClientRect(); return ev.clientX >= r.left && ev.clientX < r.right; });
      if (target) drag.day = target.day;
      const home = layers.find((l) => l.day === day)?.node.getBoundingClientRect();
      const first = layers[0]?.node.getBoundingClientRect(), last = layers[layers.length - 1]?.node.getBoundingClientRect();
      const dx = home && first && last ? rubber(ev.clientX - drag.x, first.left - home.left, last.left - home.left, home.width) : 0;
      const shown = rubber(raw, lo, top, (hi - lo) * 0.4);
      paint(shown, shown + len, dx, drag.s, drag.e);
    } else if (drag.mode === 'top') {
      const raw = s0 + dMin;
      drag.s = clamp(snap(raw), lo, e0 - MIN_LEN);
      paint(rubber(raw, lo, e0 - MIN_LEN, 60), e0, 0, drag.s, e0);
    } else {
      const raw = e0 + dMin;
      drag.e = clamp(snap(raw), s0 + MIN_LEN, hi);
      paint(s0, rubber(raw, s0 + MIN_LEN, hi, 60), 0, s0, drag.e);
    }
  });

  node.addEventListener('pointerup', (ev) => { if (drag && ev.pointerId === drag.id) finish(true); });
  node.addEventListener('pointercancel', () => finish(false));
  node.addEventListener('lostpointercapture', () => { if (drag) finish(true); });

  node.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (justDragged) { justDragged = false; return; }               // the release of a drag is not a click
    openDetail(t.id);
  });
}

/** Write a moved or resized block back to the task. */
function commitBlock(t, b, { mode, day, s, e }) {
  const startIso = `${day}T${minToHhmm(s)}`, endIso = `${day}T${minToHhmm(e)}`;
  const oldLen = hhmmToMin(b.end.slice(11)) - hhmmToMin(b.start.slice(11));
  const newLen = e - s;
  snapshot(mode === 'move' ? 'move time block' : 'resize time block');

  if (b.ghost) {
    // a fixed-time appointment: its time is due.time and its length is the estimate
    updateTask(t.id, { due: { ...(t.due || {}), date: day, time: minToHhmm(s) }, duration: newLen });
  } else {
    const blocks = sortBy((t.timeBlock || []).map((x) => (x.start === b.start && x.end === b.end ? { start: startIso, end: endIso } : x)), (x) => x.start);
    const patch = { timeBlock: blocks };
    // resizing changes how much time the task takes; keep any unscheduled remainder
    if (newLen !== oldLen) patch.duration = Math.max(MIN_LEN, (t.duration || oldLen) + (newLen - oldLen));
    // a block can't sit after the date it's due by — follow the scheduler's rule
    const firstDay = blocks[0].start.slice(0, 10), lastDay = blocks[blocks.length - 1].start.slice(0, 10);
    if (!t.due?.date || t.due.date < lastDay) patch.due = { ...(t.due || {}), date: t.due?.date ? lastDay : firstDay };
    // a timed task with a single block keeps its time in step with that block
    if (t.due?.time && blocks.length === 1) patch.due = { ...t.due, date: day, time: minToHhmm(s) };
    updateTask(t.id, patch);
  }

  toastUndo(mode === 'move'
    ? `Moved to ${fmtDate(day)}, ${fmtTime(minToHhmm(s))}`
    : `${fmtTime(minToHhmm(s))}–${fmtTime(minToHhmm(e))} · ${fmtDur(newLen)}`);
}

function blocksFor(day) {
  const out = [];
  for (const t of state.tasks) {
    if (t.completed && !state.settings.showCompleted) continue;
    const blocks = (t.timeBlock || []).filter((b) => b.start.slice(0, 10) === day);
    blocks.forEach((b, i) => out.push({ ...b, task: t, session: i + 1, sessions: t.timeBlock.length }));
    if (!blocks.length && t.due?.date === day && t.due.time && !t.completed) {
      const s = hhmmToMin(t.due.time);
      out.push({ start: `${day}T${t.due.time}`, end: `${day}T${minToHhmm(s + (t.duration || 30))}`, task: t, ghost: true, session: 1, sessions: 1 });
    }
  }
  return sortBy(out, (b) => b.start);
}

function blockMenu(e, t, b) {
  return menu(e, [
    { label: 'Open task', icon: 'eye', onClick: () => openDetail(t.id) },
    { label: 'Unschedule', icon: 'x', onClick: () => { snapshot('unschedule'); updateTask(t.id, { timeBlock: (t.timeBlock || []).filter((x) => x.start !== b.start) }); } },
    { label: 'Move +1 day', icon: 'chevronRight', onClick: () => {
      snapshot('move block');
      updateTask(t.id, { timeBlock: (t.timeBlock || []).map((x) => x.start === b.start ? { start: addDays(x.start.slice(0, 10), 1) + x.start.slice(10), end: addDays(x.end.slice(0, 10), 1) + x.end.slice(10) } : x) });
    } },
  ]);
}

function quickBlock(day, min) {
  import('./cmdk.js').then((m) => m.openQuickAdd({ due: { date: day, time: minToHhmm(min) } }));
}

/* ---------------------------- month ---------------------------- */
function renderMonth(host, opts) {
  const anchor = parseYmd(state.ui.calAnchor || today());
  const y = anchor.getFullYear(), mo = anchor.getMonth();
  const first = new Date(y, mo, 1);
  const ws = state.settings.weekStart;
  const lead = (first.getDay() - ws + 7) % 7;
  const gridStart = addDays(ymd(first), -lead);

  const page = el('div', { class: 'cal page wide' });
  host.append(page);
  page.append(el('div', { class: 'cal-toolbar' },
    el('button', { class: 'iconbtn', onClick: () => { state.ui.calAnchor = ymd(new Date(y, mo - 1, 1)); emit(); } }, icon('chevronLeft')),
    el('button', { class: 'btn sm ghost', onClick: () => { state.ui.calAnchor = today(); emit(); } }, 'Today'),
    el('button', { class: 'iconbtn', onClick: () => { state.ui.calAnchor = ymd(new Date(y, mo + 1, 1)); emit(); } }, icon('chevronRight')),
    el('h2', { class: 'cal-title' }, `${MON[mo]} ${y}`)));

  const head = el('div', { class: 'mhead' });
  for (let i = 0; i < 7; i++) head.append(el('div', { class: 'mhead-d' }, DOW[(i + ws) % 7]));
  page.append(head);

  const grid = el('div', { class: 'mgrid' });
  for (let i = 0; i < 42; i++) {
    const d = addDays(gridStart, i);
    const dt = parseYmd(d);
    const tasks = sortBy(state.tasks.filter((t) => t.due?.date === d && (!t.completed || state.settings.showCompleted)), (t) => t.priority);
    const cell = el('div', { class: 'mcell' + (dt.getMonth() !== mo ? ' out' : '') + (d === today() ? ' today' : '') },
      el('span', { class: 'md' }, String(dt.getDate())));
    for (const t of tasks.slice(0, 4)) {
      cell.append(el('div', { class: `mtask p${t.priority}` + (t.completed ? ' done' : ''), title: t.content, onClick: () => openDetail(t.id) }, t.content));
    }
    if (tasks.length > 4) cell.append(el('div', { class: 'mcell-more' }, `+${tasks.length - 4} more`));
    dropZone(cell, {
      accepts: (id) => getTask(id)?.due?.date !== d,
      drop: (id) => { const t = getTask(id); if (!t) return; snapshot('reschedule'); updateTask(t.id, { due: { ...(t.due || {}), date: d } }); toastUndo(`Moved to ${fmtDate(d)}`); },
    });
    cell.addEventListener('dblclick', () => import('./cmdk.js').then((m) => m.openQuickAdd({ due: { date: d } })));
    grid.append(cell);
  }
  page.append(grid);
}
