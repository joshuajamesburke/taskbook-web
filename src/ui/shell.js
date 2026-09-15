/* ---------------------------------------------------------------
   shell.js — UI primitives: menus, modals, toasts, pickers.
   --------------------------------------------------------------- */
import { el, $, icon, clamp, COLORS, colorOf, esc } from '../util.js';
import { undo, canUndo } from '../store.js';

/* ------------------------------ toast ------------------------------ */
export function toast(message, { action, actionLabel, ms = 4200 } = {}) {
  const host = $('#toasts');
  const node = el('div', { class: 'toast' }, el('span', {}, message));
  if (action) node.append(el('button', { class: 'toast-action', onClick: () => { action(); node.remove(); } }, actionLabel || 'Undo'));
  node.append(el('button', { class: 'toast-dismiss', onClick: () => node.remove(), title: 'Dismiss' }, icon('x')));
  host.append(node);
  const timer = setTimeout(() => { node.style.opacity = '0'; setTimeout(() => node.remove(), 200); }, ms);
  node.addEventListener('mouseenter', () => clearTimeout(timer));
  return node;
}
export function toastUndo(message) {
  if (!canUndo()) return toast(message);
  return toast(message, { action: () => { const l = undo(); toast(l ? `Reverted: ${l}` : 'Reverted'); }, actionLabel: 'Undo' });
}

/* ------------------------------ menu ------------------------------ */
let openMenu = null;
export function closeMenu() { openMenu?.remove(); openMenu = null; }
document.addEventListener('click', (e) => { if (openMenu && !openMenu.contains(e.target)) closeMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && openMenu) { closeMenu(); e.stopPropagation(); } }, true);

/**
 * @param {MouseEvent|HTMLElement} anchor
 * @param {Array<{label,icon?,right?,danger?,onClick?,sep?,header?,checked?}>} items
 */
export function menu(anchor, items) {
  closeMenu();
  const m = el('div', { class: 'menu' });
  for (const it of items.flat().filter(Boolean)) {
    if (it.sep) { m.append(el('div', { class: 'sep' })); continue; }
    if (it.header) { m.append(el('div', { class: 'hd' }, it.header)); continue; }
    if (it.node) { m.append(it.node); continue; }
    m.append(el('div', {
      class: 'mi' + (it.danger ? ' danger' : ''),
      onClick: (e) => { e.stopPropagation(); if (it.keepOpen !== true) closeMenu(); it.onClick?.(e); },
    },
      it.icon ? icon(it.icon) : it.dot ? el('span', { class: 'dot', style: { background: colorOf(it.dot) } }) : el('span', { class: 'mi-gap' }),
      el('span', {}, it.label),
      it.checked ? icon('check', 'r') : it.right ? el('span', { class: 'r' }, it.right) : null,
    ));
  }
  document.body.append(m);
  const r = anchor instanceof Element ? anchor.getBoundingClientRect()
    : { left: anchor.clientX, top: anchor.clientY, bottom: anchor.clientY, right: anchor.clientX, width: 0, height: 0 };
  const mr = m.getBoundingClientRect();
  m.style.left = clamp(r.left, 8, innerWidth - mr.width - 8) + 'px';
  m.style.top = (r.bottom + mr.height > innerHeight - 8 ? Math.max(8, r.top - mr.height - 4) : r.bottom + 4) + 'px';
  openMenu = m;
  return m;
}

/* ------------------------------ modal ------------------------------ */
let openModals = [];
export function modal({ title, body, footer, wide = false, onClose, icon: ic } = {}) {
  const ov = el('div', { class: 'overlay' });
  const box = el('div', { class: 'modal' + (wide ? ' lg' : '') });
  const close = () => { ov.remove(); box.remove(); openModals = openModals.filter((x) => x !== api); onClose?.(); };
  const api = { close, box, setBody: (n) => { const b = box.querySelector('.m-body'); b.replaceChildren(n); }, setFooter: (n) => { box.querySelector('.m-foot')?.replaceChildren(...[n].flat().filter(Boolean)); } };

  box.append(
    el('div', { class: 'm-head' }, ic ? icon(ic) : null, el('span', {}, title || ''), el('span', { class: 'spacer' }),
      el('button', { class: 'iconbtn', onClick: close, title: 'Close (Esc)' }, icon('x'))),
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
