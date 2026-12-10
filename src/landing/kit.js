/* ---------------------------------------------------------------
   landing/kit.js — the app's own pieces, built for the landing page.

   The close-ups have to look exactly like the app, so these mirror the
   DOM that task.js and composer.js produce, element for element, with
   the same classes, icons and date formatting. They are rebuilt here
   rather than imported because the real builders read and write the
   store: a stray save() on this page would overwrite the visitor's
   own taskbook in localStorage. util.js has no such dependency.
   --------------------------------------------------------------- */
import { el, icon, colorOf, fmtDate, fmtTime, fmtDur, minToHhmm, today, addDays, dayDiff, parseYmd, MON, dateTone } from '../util.js';

/** A date this many days from the visitor's today, so every demo reads true on any day. */
export const day = (n) => addDays(today(), n);

/** Upcoming's group heading: "Tomorrow · Oct 8" (views.js dayLabel). */
export function dayLabel(d) {
  const diff = dayDiff(d, today());
  const name = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow'
    : ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][parseYmd(d).getDay()];
  return `${name} · ${MON[parseYmd(d).getMonth()]} ${parseYmd(d).getDate()}`;
}

/**
 * A task row, as task.js taskRow() builds it (without the hover-only actions).
 * @param {{title, priority?, desc?, due?:{date,time?,recurring?}, duration?, labels?, energy?,
 *          waitingOn?, project?:{name,color}, done?, subs?:{done, total, open}, assist?}} t
 */
export function taskRow(t) {
  const meta = el('div', { class: 't-meta' });
  if (t.due?.date) {
    meta.append(el('span', { class: 'mi due', 'data-tone': dateTone(t.due.date) }, t.due.recurring ? icon('repeat') : null,
      el('span', {}, fmtDate(t.due.date) + (t.due.time ? ', ' + fmtTime(t.due.time) : ''))));
  }
  if (t.duration) meta.append(el('span', { class: 'mi' }, fmtDur(t.duration)));
  if (t.subs) meta.append(el('span', { class: 'subcount' }, icon(t.subs.open ? 'chevronDown' : 'chevronRight'),
    el('span', {}, `${t.subs.done}/${t.subs.total} subtasks`)));
  if (t.waitingOn) meta.append(el('span', { class: 'dep-warn' }, icon('link'), el('span', {}, `waiting on ${t.waitingOn}`)));
  for (const name of t.labels || []) meta.append(el('span', { class: 'chip lab' }, '@' + name));
  if (t.energy) meta.append(el('span', { class: 'chip' }, t.energy));
  // made by Assist (aiMeta.generated)
  if (t.assist) meta.append(el('span', { class: 'chip assist' }, icon('assist'), 'assist'));
  if (t.project) meta.append(el('span', { class: 'mi proj' },
    el('span', { class: 'dot sm', style: { background: colorOf(t.project.color) } }), el('span', {}, t.project.name)));
  return el('div', { class: 'task' + (t.done ? ' done' : '') },
    el('span', { class: `check p${t.priority || 4}` + (t.done ? ' on' : '') }, icon('check')),
    el('div', { class: 't-body' }, el('div', { class: 't-title' }, t.title),
      t.desc ? el('div', { class: 't-desc' }, t.desc) : null,
      meta.childElementCount ? meta : null));
}

/** A section heading in a list (views.js renderList). */
export function secHead(label, count, meta) {
  return el('div', { class: 'sec-head static' },
    el('span', { class: 'twisty open' }, icon('chevronRight')),
    el('span', {}, label),
    el('span', { class: 'ct' }, String(count)),
    meta ? el('span', { class: 'ct' }, meta) : null);
}

export const addRow = (label = 'Add task') =>
  el('div', { class: 'addrow' }, el('span', { class: 'plus' }, icon('plus')), el('span', {}, label));

/* ------------------------------ the composer ------------------------------ */
/** One of the composer's field chips (composer.js chip()). */
export const fieldChip = (ic, label, set) =>
  el('span', { class: 'btn sm ghost' + (set ? ' set' : '') }, icon(ic), el('span', {}, label));

/** The composer's chip bar for a parse state (composer.js renderBar). */
export function composerBar(s) {
  return [
    fieldChip('calendar', s.date || 'Date', !!s.date),
    fieldChip('flag', s.priority || 'Priority', !!s.priority),
    fieldChip('tag', s.labels || 'Labels'),
    fieldChip('clock', s.estimate || 'Estimate'),
    el('span', { class: 'grow' }),
    fieldChip('hash', s.project || 'Project', !!s.project),
  ];
}

/** The quick-add dialog's box, with its composer inside (cmdk.js openQuickAdd + composer.js). */
export function quickAddBox() {
  const text = el('span', { class: 'lp-typed' });
  const caret = el('span', { class: 'lp-caret' });
  const ph = el('span', { class: 'lp-ph' }, 'Task name — try “Draft brief tomorrow at 2pm p1 #Work @deep for 90m”');
  const ci = el('div', { class: 'ci' }, text, caret, ph);
  const pills = el('div', { class: 'parsed' });
  const bar = el('div', { class: 'cbar' });
  const add = el('span', { class: 'btn primary sm' }, 'Add task');
  const box = el('div', { class: 'lp-modal' }, el('div', { class: 'composer' }, ci, pills, bar,
    el('div', { class: 'cfoot' },
      el('span', { class: 'btn sm' }, icon('file'), 'Description'),
      el('span', { class: 'grow' }),
      el('span', { class: 'btn ghost sm' }, 'Cancel'),
      add)));
  return { box, text, ph, pills, bar, add };
}

/* ------------------------------ page furniture ------------------------------ */
/** The progress ring (shell.js ring()). */
export function ring(pct, size = 62) {
  const r = (size - 4) / 2, c = 2 * Math.PI * r;
  const color = pct >= 75 ? 'var(--accent)' : pct >= 45 ? 'var(--ink-2)' : 'var(--critical)';
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', size); svg.setAttribute('height', size);
  const circle = (stroke, dash) => {
    const p = document.createElementNS(ns, 'circle');
    for (const [k, v] of Object.entries({ cx: size / 2, cy: size / 2, r, fill: 'none', stroke, 'stroke-width': 3, 'stroke-linecap': 'round' })) p.setAttribute(k, v);
    if (dash) p.setAttribute('stroke-dasharray', `${c * pct / 100} ${c}`);
    return p;
  };
  svg.append(circle('var(--line-strong)'), circle(color, true));
  return el('div', { class: 'ring', style: { width: size + 'px', height: size + 'px' } }, svg,
    el('div', { class: 'num', style: { color } }, String(pct)));
}

/** A list page's heading (views.js renderList). */
export const pageHead = (title, count, sub) => el('div', { class: 'page-head' },
  el('h1', { class: 'page-title' }, title, el('span', { class: 'count' }, String(count))),
  sub ? el('div', { class: 'page-sub' }, sub) : null);

/**
 * A project's health card (views.js projectHeader).
 * @param {{pct, stats:Array<[label, value, crit?]>, warn?}} h
 */
export const projectHeader = (h) => el('div', { class: 'score' },
  ring(h.pct, 54),
  el('div', { class: 'grow' },
    el('div', { class: 'kv-row' }, ...h.stats.map(([k, v, crit]) => el('div', {},
      el('div', { class: 'kv-k' }, k), el('div', { class: 'kv-v' + (crit ? ' crit' : '') }, v)))),
    h.warn ? el('div', { class: 'small mt-12 critical' }, h.warn) : null),
  el('span', { class: 'btn assist' }, icon('assist'), 'Review plan'));

/** A toast with Undo (shell.js toastUndo). */
export const toast = (message) => el('div', { class: 'toast lp-toast' }, el('span', {}, message),
  el('button', { type: 'button', class: 'toast-action' }, 'Undo'),
  el('button', { type: 'button', class: 'toast-dismiss' }, icon('x')));

/** The pointer that does the clicking in a demo. Not part of the app, so it is drawn plainly. */
const ARROW = '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3l14 8-6 1.5L10 19z" fill="#17171B" stroke="#FFFFFF" stroke-width="1.5" stroke-linejoin="round"/></svg>';
const RESIZE = '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l4 5h-2.5v10H16l-4 5-4-5h2.5V7H8z" fill="#17171B" stroke="#FFFFFF" stroke-width="1.4" stroke-linejoin="round"/></svg>';
export function cursor() {
  const n = el('span', { class: 'lp-cursor' });
  n.innerHTML = ARROW;
  /** Switch between the arrow and the up-down resize pointer the app shows over a block's edge. */
  n.kind = (k) => { if (n.dataset.kind !== k) { n.dataset.kind = k; n.innerHTML = k === 'resize' ? RESIZE : ARROW; } };
  return n;
}

/**
 * Size a close-up to its frame: as big as the width allows (up to `max`), but small enough
 * that `last` (plus `peek` px of whatever follows) is in view. Measured unzoomed.
 * @returns {number} the zoom applied
 */
export function fitZoom(frame, inner, last, { max = 1.25, min = 0.7, width = 640, peek = 0, avail = Infinity } = {}) {
  inner.style.zoom = 1;
  const cs = getComputedStyle(frame);
  const px = (v) => parseFloat(v) || 0;
  const padX = px(cs.paddingLeft) + px(cs.paddingRight), padY = px(cs.paddingTop) + px(cs.paddingBottom) + 2;
  const need = last.offsetTop + last.offsetHeight + peek;
  const z = Math.max(min, Math.min(max, (frame.clientWidth - padX) / width, (avail - padY) / need));
  inner.style.zoom = z;
  frame.style.height = Math.min(avail, need * z + padY) + 'px';
  return z;
}

/* ------------------------------ board ------------------------------ */
/**
 * A board card (task.js taskCard).
 * @param {{title, priority?, desc?, due?:{date}, duration?, labels?, blocked?}} t
 */
export function boardCard(t) {
  const meta = el('div', { class: 't-meta' });
  if (t.due?.date) {
    meta.append(el('span', { class: 'mi due', 'data-tone': dateTone(t.due.date) }, icon('calendar'),
      el('span', {}, fmtDate(t.due.date, { weekday: false }))));
  }
  if (t.duration) meta.append(el('span', { class: 'mi' }, icon('clock'), el('span', {}, fmtDur(t.duration))));
  if (t.blocked) meta.append(el('span', { class: 'dep-warn' }, icon('link'), el('span', {}, 'blocked')));
  (t.labels || []).forEach((n) => meta.append(el('span', { class: 'chip lab' }, '@' + n)));
  const card = el('div', { class: 'card' },
    el('div', { class: 'ct-row' },
      el('span', { class: `check p${t.priority || 4}` }, icon('check')),
      el('div', { class: 'grow' }, el('div', { class: 'card-title' }, t.title),
        t.desc ? el('div', { class: 't-desc' }, t.desc) : null)));
  if (meta.childElementCount) card.append(meta);
  return card;
}

/** A board column's heading (views.js renderBoard). */
export const colHead = (name, count, minutes) => el('div', { class: 'col-head' },
  el('span', {}, name), el('span', { class: 'ct' }, String(count)), el('span', { class: 'spacer' }),
  el('span', { class: 'ct' }, fmtDur(minutes) || ''),
  el('span', { class: 'iconbtn sm' }, icon('more')));

/**
 * The topbar of a project view (views.js renderTopbar): crumb on board and calendar,
 * the progress button, the layout switch and the right-hand controls.
 */
export const topbar = ({ name, color, glyph, pct, layout, range = 'week', assistOn = false }) => el('div', { class: 'topbar' },
  el('span', { class: 'iconbtn' }, icon('menu')),
  layout !== 'list' ? el('div', { class: 'crumb' }, glyph ? icon(glyph) : el('span', { class: 'dot', style: { background: colorOf(color) } }), el('strong', {}, name)) : el('span'),
  el('span', { class: 'spacer' }),
  pct === undefined ? null : el('span', { class: 'btn sm' }, el('span', { class: 'bar-inline' },
    el('div', { class: 'bar' }, el('i', { class: pct > 66 ? 'ok' : pct > 33 ? '' : 'warn', style: { width: pct + '%' } }))), `${pct}%`),
  layout === 'calendar' ? el('div', { class: 'seg' }, ...['Day', 'Week', 'Month'].map((l) => el('button', { type: 'button', class: l.toLowerCase() === range ? 'on' : '' }, l))) : null,
  el('div', { class: 'seg' }, ...['List', 'Board', 'Calendar'].map((l) => el('button', { type: 'button', class: l.toLowerCase() === layout ? 'on' : '' }, l))),
  el('span', { class: 'iconbtn' }, icon('filter')),
  el('span', { class: 'btn sm assist lp-assistbtn' + (assistOn ? ' set' : '') }, icon('assist'), 'Assist'),
  el('span', { class: 'iconbtn' }, icon('more')));

/* ------------------------------ the week grid ------------------------------ */
/**
 * The calendar's time grid (calendar.js renderTimeGrid) for the given days and hours,
 * with one absolutely placed layer per day for blocks, as placeBlocks() does it.
 * Times are minutes since midnight; positions are grid-local pixels.
 */
export function weekGrid({ days, h0, h1, cap = 390 }) {
  const ROW = 48, PX = (ROW + 1) / 60;
  const heads = days.map(() => el('div', { class: 'cal-hcell' }));
  const grid = el('div', { class: 'cal-grid lp-calgrid' }, el('div', { class: 'cal-hcell' }), ...heads);
  const cells = [];
  for (let h = h0; h < h1; h++) {
    grid.append(el('div', { class: 'cal-hour' }, `${(h % 12) || 12}${h < 12 ? 'am' : 'pm'}`));
    days.forEach((d, i) => { const c = el('div', { class: 'cal-cell' }); grid.append(c); if (h === h0) cells[i] = c; });
  }
  const layers = days.map(() => el('div', { class: 'lp-layer' }));
  grid.append(...layers);
  const y = (m) => (m - h0 * 60) * PX;
  const span = (s, e) => `${fmtTime(minToHhmm(s))}–${fmtTime(minToHhmm(e))} · ${fmtDur(e - s)}`;

  /** A task's time block: title, and its times once it is tall enough to show them. */
  const block = (s, e, title, priority, extra = '') => {
    const h = Math.max(15, (e - s) * PX - 2);
    return el('div', { class: `blk p${priority}` + (h < 28 ? ' short' : ''), style: { top: y(s) + 'px', height: h + 'px' } },
      el('div', { class: 'blk-h top' }), el('div', { class: 'blk-h bot' }),
      el('div', { class: 'bt' }, title), h > 30 ? el('div', { class: 'bm' }, span(s, e) + extra) : null);
  };
  /** Time Google Calendar reports as taken: times only, never what the event is. */
  const busy = (s, e) => {
    const h = Math.max(8, (e - s) * PX - 2);
    return el('div', { class: 'blk busy' + (h < 28 ? ' short' : ''), style: { top: y(s) + 'px', height: h + 'px' } }, el('div', { class: 'bt' }, 'Busy'));
  };
  /** The day headers with each day's load against its capacity (weekends are off). */
  let key = '';
  const drawHeads = (loads) => {
    if (loads.join() === key) return;
    key = loads.join();
    days.forEach((d, i) => {
      const dow = parseYmd(d).getDay(), c = dow === 0 || dow === 6 ? 0 : cap, l = loads[i] || 0;
      heads[i].replaceChildren(...[                                       // replaceChildren would print a null
        el('div', { class: 'dn' }, ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dow]), el('div', { class: 'dd' }, String(parseYmd(d).getDate())),
        c ? el('div', { class: 'cal-bar' }, el('div', { class: 'bar' },
          el('i', { class: l > c ? 'danger' : l > c * 0.8 ? 'warn' : 'ok', style: { width: Math.min(100, Math.round((l / c) * 100)) + '%' } }))) : null,
        el('div', { class: 'cal-load' }, c ? `${fmtDur(l) || '0m'} / ${fmtDur(c)}` : 'off')].filter(Boolean));
    });
  };
  /** Lay the day layers over their columns; returns column positions and the grid's first-row top. */
  const measure = () => {
    const cols = cells.map((c) => ({ x: c.offsetLeft, w: c.offsetWidth }));
    const top = cells[0].offsetTop;
    layers.forEach((l, i) => Object.assign(l.style, { left: cols[i].x + 'px', top: top + 'px', width: cols[i].w + 'px', height: (h1 - h0) * (ROW + 1) + 'px' }));
    return { cols, top };
  };
  return { grid, heads, layers, y, PX, span, block, busy, drawHeads, measure };
}

/** The week view's toolbar (calendar.js): ‹ Today ›, the range, and Auto time-block. */
export function calToolbar(days) {
  const first = parseYmd(days[0]);
  return el('div', { class: 'cal-toolbar' },
    el('span', { class: 'iconbtn' }, icon('chevronLeft')), el('span', { class: 'btn sm ghost' }, 'Today'), el('span', { class: 'iconbtn' }, icon('chevronRight')),
    el('h2', { class: 'cal-title' }, `${MON[first.getMonth()]} ${first.getDate()} – ${fmtDate(days[days.length - 1], { weekday: false })}`),
    el('span', { class: 'grow' }),
    el('span', { class: 'btn sm assist' }, icon('assist'), 'Auto time-block'));
}

/* ------------------------------ Assist ------------------------------ */
/** The Assist panel (aipanel.js build + composer), empty. */
export function assistPanel({ source = 'taskbook', chips = [] } = {}) {
  const thread = el('div', { class: 'ai-thread' });
  const input = el('textarea', { rows: 2, placeholder: 'Ask about your tasks, or tell me what to change…', tabIndex: -1 });
  const cmdRow = el('div', { class: 'cmd-row', hidden: true });
  const box = el('div', { class: 'ai-box' }, cmdRow, input,
    el('div', { class: 'ai-drophint' }, icon('paperclip'), 'Drop to attach: PDFs, images, text'), el('div', { class: 'row' },
    el('button', { type: 'button', class: 'iconbtn lg' }, icon('paperclip')),
    el('button', { type: 'button', class: 'slash-btn' }, '/'),
    el('span', { class: 'ai-hint' }, 'Type / for actions'),
    el('button', { type: 'button', class: 'btn accent-fill' }, 'Send')));
  const panel = el('aside', { class: 'ai-panel' },
    el('div', { class: 'ai-head' },
      el('span', { class: 'ttl' }, 'Assist'), el('span', { class: 'ai-badge' }, 'AI'), el('span', { class: 'ai-source' }, source),
      el('span', { class: 'spacer' }),
      ...['history', 'pen', 'x'].map((n) => el('button', { type: 'button', class: 'iconbtn lg' }, icon(n)))),
    thread,
    el('div', { class: 'ai-compose' },
      el('div', { class: 'ai-chips' }, ...chips.map((c) => el('button', { type: 'button', class: 'chip-sugg' }, c))),
      el('div', { class: 'chat-files' }), box));
  return { panel, thread, input, box, cmdRow, files: panel.querySelector('.chat-files') };
}

/** What you sent, with the files that went with it (aipanel.js message). */
export const userMsg = (text, files = []) => el('div', { class: 'msg you' }, text,
  files.length ? el('div', { class: 'msg-files' }, ...files.map((n) => el('span', { class: 'chip' }, icon('file'), n))) : null);

/** A file waiting in the composer to go with the next message (aipanel.js drawFiles). */
export const fileChip = (name) => el('span', { class: 'chip' }, icon('file'), name,
  el('button', { type: 'button', class: 'chip-x' }, icon('x')));

/**
 * An answer: thinking dots, or a sentence with its highlighted phrase and an optional card.
 * @param {{thinking?, hl?, text?, card?}} m
 */
export function botMsg(m) {
  const body = el('div', { class: 'body' });
  if (m.thinking) body.append(el('div', { class: 'thinking' }, el('span', { class: 'dots' }, el('i'), el('i'), el('i')), m.thinking));
  else {
    body.append(el('div', { class: 'txt' }, m.hl ? el('span', { class: 'hl' }, m.hl) : null, m.text || ''));
    if (m.card) body.append(m.card);
  }
  return el('div', { class: 'msg bot' }, el('span', { class: 'mark', 'aria-hidden': 'true' }), body);
}

/**
 * A change card (aipanel.js changeCard): from → to, three examples, "+ N more", Show all and Undo.
 * @param {{from, to, count, items:string[], undone?}} c
 */
export function changeCard(c) {
  const arrow = icon('arrowRight');
  arrow.setAttribute('class', 'arr');
  return el('div', { class: 'change' + (c.undone ? ' done' : '') },
    el('div', { class: 'change-h' }, el('span', { class: 'from' }, c.from), arrow, el('span', { class: 'to' }, c.to),
      el('span', { class: 'n' }, c.undone ? 'undone' : c.count)),
    el('ul', { class: 'change-list' }, ...c.items.slice(0, 3).map((t) => el('li', {}, t)),
      c.items.length > 3 ? el('li', { class: 'more' }, `+ ${c.items.length - 3} more`) : null),
    el('div', { class: 'change-f' }, c.undone ? null : el('button', { type: 'button', class: 'btn sm ghost' }, 'Show all'),
      c.undone ? null : el('button', { type: 'button', class: 'btn sm ghost' }, 'Undo')));
}

/**
 * What an answer in your own words changed, or proposes to (aipanel.js actionCard).
 * @param {{status:'pending'|'applied'|'cancelled', actions:Array<{verb,text,meta?}>, summary?}} m
 */
export function actionCard(m) {
  const n = m.actions.length;
  return el('div', { class: 'change' },
    el('div', { class: 'change-h' }, el('span', { class: 'from' }, m.status === 'pending' ? 'Proposed' : 'Applied'),
      el('span', { class: 'n' }, `${n} change${n > 1 ? 's' : ''}`)),
    el('ul', { class: 'change-list' }, ...m.actions.map((a) => el('li', { class: m.status === 'cancelled' ? 'more' : '' },
      m.status === 'pending' ? el('input', { class: 'cbx', type: 'checkbox', checked: true, tabIndex: -1 }) : null, m.status === 'pending' ? ' ' : null,
      el('strong', {}, a.verb), ' ', a.text, a.meta ? el('span', { class: 'muted' }, ' · ' + a.meta) : null))),
    el('div', { class: 'change-f' }, ...(m.status === 'pending'
      ? [el('button', { type: 'button', class: 'btn sm ghost' }, 'Cancel'), el('button', { type: 'button', class: 'btn sm accent-fill' }, 'Apply')]
      : [el('span', { class: 'muted small grow' }, m.status === 'cancelled' ? 'Not applied.' : `Done — ${m.summary}.`),
        m.status === 'applied' ? el('button', { type: 'button', class: 'btn sm ghost' }, 'Undo') : null])));
}

/**
 * Assist's question card (aipanel.js questionCard): a tab per question, the current one's options and its own
 * answer field, Skip all and Next or Continue. With `answers`, the card it becomes once they are given.
 * @param {{questions:Array<{header, question, options:string[]}>, step?:number, picks?:Array<number|undefined>, answers?:string[]}} m
 */
export function questionCard(m) {
  if (m.answers) {
    return el('div', { class: 'ask done' }, ...m.questions.map((q, i) => el('div', { class: 'ask-line' }, el('span', { class: 'ask-tag' }, q.header), m.answers[i])));
  }
  const n = m.questions.length, step = m.step || 0, last = step === n - 1, picks = m.picks || [];
  const q = m.questions[step], has = (i) => picks[i] != null;
  return el('div', { class: 'ask' },
    n > 1 ? el('div', { class: 'ask-tabs' }, ...m.questions.map((x, i) => el('button', {
      type: 'button', class: 'ask-tab' + (i === step ? ' on' : '') + (has(i) ? ' done' : ''),
    }, has(i) ? icon('check') : null, x.header))) : null,
    el('div', { class: 'ask-q' },
      el('div', { class: 'ask-qh' }, n === 1 ? el('span', { class: 'ask-tag' }, q.header) : null, el('span', { class: 'grow' }, q.question)),
      el('div', { class: 'ask-opts' },
        ...q.options.map((o, j) => el('button', { type: 'button', class: 'ask-opt' + (picks[step] === j ? ' on' : '') },
          el('span', { class: 'ask-mark' }, picks[step] === j ? icon('check') : null), el('span', { class: 'ask-ol' }, el('b', {}, o)))),
        el('input', { class: 'inp ask-other', placeholder: 'Something else…', tabIndex: -1 }))),
    el('div', { class: 'ask-f' },
      el('span', { class: 'muted small grow' }, n > 1 ? `${step + 1} of ${n}` : 'Or skip, and I’ll go with my best guess.'),
      el('button', { type: 'button', class: 'btn sm ghost' }, n > 1 ? 'Skip all' : 'Skip'),
      step > 0 ? el('button', { type: 'button', class: 'btn sm ghost' }, 'Back') : null,
      el('button', { type: 'button', class: 'btn sm accent-fill', disabled: last && !picks.some((x) => x != null) }, last ? 'Continue' : 'Next')));
}

/** commands.js COMMANDS, in menu order: [command, title, description, what the words after it are read as]. */
export const COMMANDS = [
  ['/brief', 'Brief me on today', 'What’s due, what slipped, where to start', 'a day — “tomorrow”, “friday”'],
  ['/breakdown', 'Break down a task', 'Split into steps with estimates', 'a task name, and how fine to cut it'],
  ['/review', 'Review my plan', 'Spot overload and conflicts', 'a project, @label or “overdue”'],
  ['/timeblock', 'Time-block my day', 'Place tasks into free time', 'what to place, and the window'],
  ['/extract', 'Extract tasks', 'From notes, an email or a syllabus', 'the notes — #project to file them'],
  ['/week', 'Review the week', 'What landed, what slipped', '“last week”, or “3 weeks ago”'],
];

/** Fill the / menu (aipanel.js) with the actions matching `q`, the `on`th of them highlighted. */
export function drawSlashMenu(menu, q, on) {
  const list = q ? COMMANDS.filter(([c]) => c.slice(1).startsWith(q)) : COMMANDS;
  menu.replaceChildren(
    el('div', { class: 'hd' }, el('span', {}, q ? `Actions matching /${q}` : 'Actions'),
      el('span', { class: 'tab-hint' }, el('span', { class: 'kbd' }, 'Tab'), 'to pick')),
    ...list.map(([c, title, desc], i) => el('button', { type: 'button', class: 'slash-item' + (i === on ? ' on' : '') },
      el('span', { class: 'cmd' }, c), el('span', { class: 'st' }, el('b', {}, title), el('span', {}, desc)))));
}

/** A command locked in as the lime-outlined chip, with what it reads beside it (aipanel.js). */
export function commandChip(cmd) {
  const [c, title, , arg] = COMMANDS.find(([x]) => x === cmd);
  return [el('span', { class: 'cmd-chip' }, el('span', { class: 'c' }, c), el('span', { class: 'l' }, title),
    el('button', { type: 'button', class: 'chip-x' }, icon('x'))), el('span', { class: 'cmd-arg' }, arg)];
}

/** Swap the composer's textarea for a drawn one, so the caret and placeholder show without focus. */
export function drawnField(ai) {
  const typed = el('span', { class: 'lp-typed' }), caret = el('span', { class: 'lp-caret' }), ph = el('span', { class: 'lp-ph' });
  ai.input.replaceWith(el('div', { class: 'lp-ta' }, typed, caret, ph));
  return {
    typed, ph,
    /** Show text, or the placeholder when there is none. */
    set(text, placeholder = 'Ask about your tasks, or tell me what to change…') { typed.textContent = text; ph.textContent = text ? '' : placeholder; },
  };
}
