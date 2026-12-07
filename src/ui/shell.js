/* ---------------------------------------------------------------
   shell.js — UI primitives: menus, modals, toasts, pickers.
   --------------------------------------------------------------- */
import { count } from '../metrics.js';
import { el, $, icon, clamp, COLORS, colorOf, esc } from '../util.js';
import { undo, canUndo, flush } from '../store.js';
import { enter, leave, flip } from './motion.js';

/* ------------------------------ toast ------------------------------
   Three at most, so a burst of completions doesn't build a tower. Hovering
   pauses the clock while you read and leaving restarts a short one — before,
   a toast you had once hovered never went away. */
const MAX_TOASTS = 3;
export function toast(message, { action, actionLabel, ms = 4200 } = {}) {
  const host = $('#toasts');
  const node = el('div', { class: 'toast', role: 'status' }, el('span', {}, message));
  let timer = null;
  const dismiss = () => { clearTimeout(timer); if (!node.classList.contains('leaving')) leave(node, { ms: 170, reflow: true }); };
  node._dismiss = dismiss;
  if (action) node.append(el('button', { class: 'toast-action', onClick: () => { action(); dismiss(); } }, actionLabel || 'Undo'));
  node.append(el('button', { class: 'toast-dismiss', onClick: dismiss, title: 'Dismiss', 'aria-label': 'Dismiss' }, icon('x')));
  host.append(node);
  const shown = [...host.children].filter((n) => !n.classList.contains('leaving'));
  shown.slice(0, Math.max(0, shown.length - MAX_TOASTS)).forEach((n) => n._dismiss ? n._dismiss() : n.remove());
  timer = setTimeout(dismiss, ms);
  node.addEventListener('mouseenter', () => clearTimeout(timer));
  node.addEventListener('mouseleave', () => { clearTimeout(timer); timer = setTimeout(dismiss, 1800); });
  return node;
}
export function toastUndo(message) {
  if (!canUndo()) return toast(message);
  return toast(message, {
    action: () => { const l = flip(() => { const r = undo(); flush(); return r; }); if (l) count('undo'); toast(l ? `Reverted: ${l}` : 'Reverted'); },
    actionLabel: 'Undo',
  });
}

/* ------------------------------ menu ------------------------------
   A menu grows out of the control that opened it and shrinks back into it.
   Arrow keys move through it, Enter picks and Escape closes, so a picker
   reached from a shortcut (T, L) can be finished without the mouse.

   It is dismissed by a press outside it, on pointer-down. Listening for the
   outside *click* closed every menu whose button didn't stop propagation on
   the very click that opened it — Sort, View options and the task panel's
   pickers never appeared. */
let openMenu = null, menuAnchor = null, menuIndex = -1, closedFrom = null;
// read live: pickers like Labels redraw their own rows as you type
const menuItems = () => (openMenu ? [...openMenu.querySelectorAll('.mi')] : []);
export function closeMenu() {
  if (!openMenu) return;
  const m = openMenu;
  openMenu = null; menuIndex = -1;
  leave(m, { ms: 120 });
}
document.addEventListener('pointerdown', (e) => {
  if (!openMenu || openMenu.contains(e.target)) return;
  // pressing the button that opened it closes it, and the click that follows mustn't reopen it
  if (menuAnchor?.contains(e.target)) closedFrom = { el: menuAnchor, at: performance.now() };
  closeMenu();
}, true);
document.addEventListener('keydown', (e) => {
  if (!openMenu) return;
  if (e.key === 'Escape') { closeMenu(); e.stopPropagation(); return; }
  const items = menuItems();
  if (!items.length) return;
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (step || e.key === 'Home' || e.key === 'End') {
    e.preventDefault(); e.stopPropagation();
    const n = items.length;
    if (menuIndex >= n) menuIndex = n - 1;
    menuIndex = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1
      : menuIndex < 0 ? (step > 0 ? 0 : n - 1) : (menuIndex + step + n) % n;
    paintMenu();
    return;
  }
  const typing = /INPUT|TEXTAREA/.test(e.target.tagName);
  if (menuIndex >= 0 && (e.key === 'Enter' || (e.key === ' ' && !typing))) {
    e.preventDefault(); e.stopPropagation();
    items[menuIndex]?.click();
  }
}, true);
function paintMenu() {
  const items = menuItems();
  items.forEach((n, i) => n.classList.toggle('on', i === menuIndex));
  items[menuIndex]?.scrollIntoView({ block: 'nearest' });
}

// a menu item's icon can carry a date's colour (tokens.css --date-*), so the picker shows what each choice will look like
const toned = (n, tone) => { if (tone) n.setAttribute('data-tone', tone); return n; };

/**
 * @param {MouseEvent|HTMLElement} anchor
 * @param {Array<{label,icon?,tone?,right?,danger?,onClick?,sep?,header?,checked?}>} items
 */
export function menu(anchor, items) {
  const anchorEl = anchor instanceof Element ? anchor : null;
  if (anchorEl && closedFrom?.el === anchorEl && performance.now() - closedFrom.at < 500) { closedFrom = null; return null; }
  closedFrom = null;
  closeMenu();
  const m = el('div', { class: 'menu', role: 'menu' });
  for (const it of items.flat().filter(Boolean)) {
    if (it.sep) { m.append(el('div', { class: 'sep', role: 'separator' })); continue; }
    if (it.header) { m.append(el('div', { class: 'hd' }, it.header)); continue; }
    if (it.node) { m.append(it.node); continue; }
    m.append(el('div', {
      class: 'mi' + (it.danger ? ' danger' : ''), role: it.checked !== undefined ? 'menuitemcheckbox' : 'menuitem',
      'aria-checked': it.checked !== undefined ? String(!!it.checked) : null,
      onClick: (e) => { e.stopPropagation(); if (it.keepOpen !== true) closeMenu(); it.onClick?.(e); },
    },
      it.icon ? toned(icon(it.icon), it.tone) : it.dot ? el('span', { class: 'dot', style: { background: colorOf(it.dot) } }) : el('span', { class: 'mi-gap' }),
      el('span', {}, it.label),
      it.checked ? icon('check', 'r') : it.right ? el('span', { class: 'r' }, it.right) : null,
    ));
  }
  document.body.append(m);
  const r = anchorEl ? anchorEl.getBoundingClientRect()
    : { left: anchor.clientX, top: anchor.clientY, bottom: anchor.clientY, right: anchor.clientX, width: 0, height: 0 };
  const mr = m.getBoundingClientRect();
  const left = clamp(r.left, 8, innerWidth - mr.width - 8);
  const above = r.bottom + mr.height > innerHeight - 8;
  m.style.left = left + 'px';
  m.style.top = (above ? Math.max(8, r.top - mr.height - 4) : r.bottom + 4) + 'px';
  // grow from the point nearest the control, so it reads as coming out of it
  m.style.transformOrigin = `${clamp(r.left + r.width / 2 - left, 0, mr.width)}px ${above ? '100%' : '0'}`;
  openMenu = m; menuAnchor = anchorEl; menuIndex = -1;
  // the pointer and the arrow keys share one highlight, so they never disagree
  m.addEventListener('mouseover', (e) => {
    const mi = e.target.closest('.mi');
    if (mi && openMenu === m) { menuIndex = menuItems().indexOf(mi); paintMenu(); }
  });
  enter(m);
  return m;
}

/* ------------------------------ modal ------------------------------
   Leaves the way it came, and hands focus back to whatever opened it. */
let openModals = [];
export function modal({ title, body, footer, wide = false, onClose, icon: ic } = {}) {
  const opener = document.activeElement;
  const ov = el('div', { class: 'overlay' });
  const box = el('div', { class: 'modal' + (wide ? ' lg' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title || 'Dialog' });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    openModals = openModals.filter((x) => x !== api);
    leave(ov, { ms: 160 }); leave(box, { ms: 160 });
    if (opener?.isConnected && !openModals.length) opener.focus({ preventScroll: true });
    onClose?.();
  };
  const api = { close, box, setBody: (n) => { const b = box.querySelector('.m-body'); b.replaceChildren(n); }, setFooter: (n) => { box.querySelector('.m-foot')?.replaceChildren(...[n].flat().filter(Boolean)); } };

  box.append(
    el('div', { class: 'm-head' }, ic ? icon(ic) : null, el('span', {}, title || ''), el('span', { class: 'spacer' }),
      el('button', { class: 'iconbtn', onClick: close, title: 'Close (Esc)', 'aria-label': 'Close' }, icon('x'))),
    el('div', { class: 'm-body' }, body || ''),
    footer !== false ? el('div', { class: 'm-foot' }, ...[footer].flat().filter(Boolean)) : null,
  );
  ov.addEventListener('click', close);
  document.body.append(ov, box);
  openModals.push(api);
  setTimeout(() => box.querySelector('input,textarea,button')?.focus(), 30);
  return api;
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && openModals.length && !openMenu) { openModals[openModals.length - 1].close(); e.stopPropagation(); }
}, true);
export const hasModal = () => openModals.length > 0;

export function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title, body: el('p', { class: 'dialog-text' }, message),
      footer: [
        el('button', { class: 'btn ghost', onClick: () => { done = true; m.close(); resolve(false); } }, 'Cancel'),
        el('button', { class: danger ? 'btn danger' : 'btn primary', onClick: () => { done = true; m.close(); resolve(true); } }, confirmLabel),
      ],
      onClose: () => { if (!done) resolve(false); },
    });
  });
}

export function promptDialog({ title, label, value = '', placeholder = '', multiline = false, confirmLabel = 'Save' }) {
  return new Promise((resolve) => {
    let done = false;
    const input = el(multiline ? 'textarea' : 'input', { class: 'inp', value, placeholder });
    const ok = () => { done = true; m.close(); resolve(input.value.trim() || null); };
    if (!multiline) input.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
    const m = modal({
      title, body: el('div', { class: 'field' }, label ? el('label', {}, label) : null, input),
      footer: [el('button', { class: 'btn ghost', onClick: () => { done = true; m.close(); resolve(null); } }, 'Cancel'),
        el('button', { class: 'btn primary', onClick: ok }, confirmLabel)],
      onClose: () => { if (!done) resolve(null); },
    });
    setTimeout(() => { input.focus(); input.select?.(); }, 40);
  });
}

/* ------------------------- color swatches ------------------------- */
export function colorPicker(current, onPick) {
  const wrap = el('div', { class: 'swatches' });
  for (const [name, hex] of Object.entries(COLORS)) {
    wrap.append(el('button', {
      class: 'sw' + (name === current ? ' on' : ''), style: { background: hex }, title: name,
      onClick: () => { wrap.querySelectorAll('.sw').forEach((s) => s.classList.remove('on')); wrap.lastFocus = name; onPick(name); [...wrap.children].find((c) => c.title === name)?.classList.add('on'); },
    }));
  }
  return wrap;
}

/* ------------------------- markdown-lite ------------------------- */
/** Renders **bold**, *italic*, `code`, and paragraph breaks. Escapes everything else. */
export function md(text) {
  const html = esc(text || '')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|\W)\*([^*\n]+)\*(?=\W|$)/g, '$1<em>$2</em>')
    .replace(/`([^`]+)`/g, '<code class="code">$1</code>')
    .replace(/\n\n/g, '<br><br>').replace(/\n/g, '<br>');
  return el('span', { html });
}

/* ------------------------- misc widgets ------------------------- */
export function segmented(options, current, onPick) {
  const wrap = el('div', { class: 'seg' });
  options.forEach((o) => wrap.append(el('button', {
    class: o.value === current ? 'on' : '', onClick: () => onPick(o.value), title: o.title || '',
  }, o.label)));
  return wrap;
}
export function ring(pct, size = 62, label) {
  const r = (size - 4) / 2, c = 2 * Math.PI * r;
  const color = pct >= 75 ? 'var(--accent)' : pct >= 45 ? 'var(--ink-2)' : 'var(--critical)';
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', size); svg.setAttribute('height', size);
  const mk = (stroke, dash) => { const p = document.createElementNS(ns, 'circle');
    p.setAttribute('cx', size / 2); p.setAttribute('cy', size / 2); p.setAttribute('r', r);
    p.setAttribute('fill', 'none'); p.setAttribute('stroke', stroke); p.setAttribute('stroke-width', '3');
    p.setAttribute('stroke-linecap', 'round');
    if (dash) { p.setAttribute('stroke-dasharray', `${c * pct / 100} ${c}`); }
    return p; };
  svg.append(mk('var(--line-strong)'), mk(color, true));
  return el('div', { class: 'ring', style: { width: size + 'px', height: size + 'px' } }, svg,
    el('div', { class: 'num', style: { color } }, label ?? String(pct)));
}
export function bar(pct, tone) {
  return el('div', { class: 'bar' }, el('i', { class: tone || '', style: { width: clamp(pct, 0, 100) + '%' } }));
}
export function spinner(text = 'Thinking') {
  return el('div', { class: 'thinking' },
    el('span', { class: 'dots' }, el('i'), el('i'), el('i')), el('span', {}, text + '…'));
}
export function emptyState(iconName, title, body, action) {
  return el('div', { class: 'empty' },
    el('div', { class: 'big' }, icon(iconName, '')), el('h3', {}, title), el('p', {}, body),
    action ? el('div', { class: 'empty-action' }, action) : null);
}
