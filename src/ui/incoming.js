/* ---------------------------------------------------------------
   incoming.js (ui) — the review list for work found elsewhere:
   Canvas assignments and the to-dos Assist found in email. Nothing
   here is a task yet; Accept makes one, Skip makes sure it never
   comes back, and both can be undone from the toast.
   --------------------------------------------------------------- */
import { el, icon, fmtDate, fmtDur, relTime, sortBy } from '../util.js';
import { state, flush } from '../store.js';
import { flip } from './motion.js';
import { toast, emptyState } from './shell.js';
import { acceptIncoming, skipIncoming, restoreIncoming } from '../incoming.js';
import { canvas, canvasMeta, syncCanvas } from '../canvas.js';
import { gmail, gmailConnected, scanGmail } from '../gmail.js';

const openSettings = (tab) => import('./settings.js').then((m) => m.openSettings(tab));
export const incomingConnected = () => { const c = canvasMeta(); return c.feed || c.token || gmailConnected(); };

function accept(ids) {
  let res = { made: [] };
  flip(() => { res = acceptIncoming(ids); flush(); });
  const { made } = res;
  if (!made.length) return;
  toast(made.length > 1 ? `${made.length} tasks added` : `Added “${made[0].content}”`, {
    actionLabel: 'Undo',
    action: () => flip(() => { restoreIncoming(res.picked, res); flush(); }),
  });
}

function skip(ids) {
  let picked = [];
  flip(() => { picked = skipIncoming(ids); flush(); });
  if (!picked.length) return;
  toast(picked.length > 1 ? `Skipped ${picked.length}` : 'Skipped. It won’t be offered again.', {
    actionLabel: 'Undo',
    action: () => flip(() => { restoreIncoming(picked); flush(); }),
  });
}

/** Look now, rather than waiting for the next automatic check. */
async function checkNow(btn) {
  btn.disabled = true;
  const said = [];
  try {
    const c = canvasMeta();
    if (c.feed || c.token) {
      const r = await syncCanvas({ manual: true }).catch((e) => { said.push(`Canvas: ${e.message}`); return null; });
      if (r) said.push(r.added ? `${r.added} new from Canvas` : 'Nothing new from Canvas');
    }
    if (gmailConnected()) {
      const n = await scanGmail({ manual: true }).catch((e) => { said.push(`Email: ${e.message}`); return null; });
      if (n !== null) said.push(n ? `${n} found in email` : 'Nothing new in email');
    }
  } finally { btn.disabled = false; }
  toast(said.join(' · ') || 'Nothing connected', { ms: said.some((s) => s.includes(':')) ? 9000 : 4000 });
}

function row(it) {
  const when = it.due ? fmtDate(it.due) + (it.time ? ` · ${it.time}` : '') : null;
  return el('div', { class: 'task inc-row', dataset: { flip: 'in:' + it.id } },
    el('span', { class: 'inc-src', title: it.source === 'canvas' ? 'From Canvas' : 'Found in an email' }, icon(it.source === 'canvas' ? 'book' : 'mail')),
    el('div', { class: 't-body' },
      el('div', { class: 't-title' }, it.title),
      it.source === 'gmail'
        ? el('div', { class: 't-desc' }, `${it.from || 'An email'}: “${it.subject || ''}”${it.why ? ` · ${it.why}` : ''}`)
        : null,
      el('div', { class: 't-meta' },
        when ? el('span', { class: 'mi due' }, icon('calendar'), when) : el('span', { class: 'mi' }, 'No date'),
        it.duration ? el('span', { class: 'mi' }, icon('clock'), fmtDur(it.duration)) : null,
        it.source === 'canvas' ? el('span', { class: 'mi' }, icon('hash'), it.course || 'Canvas') : null,
        it.link ? el('a', { class: 'mi', href: it.link, target: '_blank', rel: 'noopener' }, icon('link'), it.source === 'canvas' ? 'Open in Canvas' : 'Open email') : null)),
    el('div', { class: 'inc-act' },
      el('button', { class: 'btn sm ghost', onClick: () => skip([it.id]) }, 'Skip'),
      el('button', { class: 'btn sm', onClick: () => accept([it.id]) }, icon('check'), 'Accept')));
}

function statusLine() {
  const bits = [];
  const c = canvasMeta();
  if (c.feed || c.token) {
    bits.push(canvas.status === 'syncing' ? 'Canvas: checking…'
      : canvas.status === 'error' ? `Canvas stopped: ${canvas.error}`
        : `Canvas checked ${canvas.lastAt ? relTime(canvas.lastAt) : 'not yet'}`);
  }
  if (gmailConnected()) {
    bits.push(gmail.status === 'scanning' ? 'Email: reading…'
      : gmail.status === 'error' ? `Email stopped: ${gmail.error}`
        : `Email checked ${gmail.lastScan ? relTime(gmail.lastScan) : 'not yet'}`);
  }
  return bits.join(' · ');
}

export function renderIncoming(host) {
  const items = state.incoming.items;
  const page = el('div', { class: 'page' });
  host.append(page);
  const connected = incomingConnected();

  page.append(el('div', { class: 'page-head' },
    el('h1', { class: 'page-title' }, icon('incoming'), 'Incoming', items.length ? el('span', { class: 'count' }, String(items.length)) : null),
    el('div', { class: 'page-sub' }, 'Assignments from Canvas and to-dos found in your email wait here until you say yes.')));

  if (connected || items.length) {
    const check = el('button', { class: 'btn sm ghost', onClick: () => checkNow(check) }, icon('refresh'), 'Check now');
    page.append(el('div', { class: 'inc-bar' },
      items.length > 1 ? el('button', { class: 'btn sm primary', onClick: () => accept(null) }, icon('check'), `Accept all ${items.length}`) : null,
      connected ? check : null,
      el('button', { class: 'btn sm ghost', onClick: () => openSettings(canvasMeta().feed || canvasMeta().token || !gmailConnected() ? 'canvas' : 'email') }, icon('settings'), 'Connections'),
      el('span', { class: 'spacer' }),
      el('span', { class: 'inc-status' }, statusLine())));
  }

  if (!items.length) {
    page.append(connected
      ? emptyState('check', 'Nothing waiting', 'New assignments and to-dos from your email show up here. Nothing becomes a task until you accept it.')
      : emptyState('incoming', 'Bring in work from elsewhere',
        'Connect Canvas to bring in your assignments, or Gmail to find the to-dos hiding in your email. Nothing becomes a task until you accept it here.',
        el('div', { class: 'flex' },
          el('button', { class: 'btn primary', onClick: () => openSettings('canvas') }, icon('book'), 'Connect Canvas'),
          el('button', { class: 'btn ghost', onClick: () => openSettings('email') }, icon('mail'), 'Connect Gmail'))));
    return;
  }

  const groups = [
    ['canvas', 'Canvas', 'book', sortBy(items.filter((x) => x.source === 'canvas'), (x) => (x.due || '9999') + (x.time || ''))],
    ['gmail', 'From your email', 'mail', sortBy(items.filter((x) => x.source === 'gmail'), (x) => -x.at)],
  ];
  for (const [source, label, ico, list] of groups) {
    if (!list.length) continue;
    page.append(el('div', { class: 'sec' },
      el('div', { class: 'sec-head static' }, icon(ico), el('span', {}, label), el('span', { class: 'ct' }, String(list.length)),
        el('span', { class: 'spacer' }),
        list.length > 1 && list.length < items.length
          ? el('button', { class: 'btn sm ghost', onClick: () => accept(list.map((x) => x.id)) }, `Accept these ${list.length}`) : null),
      el('div', { class: 'sec-body' }, ...list.map(row))));
    if (source === 'gmail') {
      page.append(el('div', { class: 'hint inc-note' }, 'Assist read these emails and suggested the tasks. Emails can’t add or change anything by themselves, so check each one before you accept it.'));
    }
  }
}
