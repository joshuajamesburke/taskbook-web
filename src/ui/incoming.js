/* ---------------------------------------------------------------
   incoming.js (ui) — the review list for work found elsewhere:
   Canvas assignments and the to-dos Assist found in email. Nothing
   here is a task yet; Accept makes one, Skip makes sure it never
   comes back, and both can be undone from the toast. Skipped items
   stay listed under Skipped, where Restore puts one back.
   --------------------------------------------------------------- */
import { el, icon, fmtDate, fmtDur, relTime, sortBy, dateTone } from '../util.js';
import { state, flush, save, emit } from '../store.js';
import { flip } from './motion.js';
import { toast, emptyState } from './shell.js';
import { acceptIncoming, skipIncoming, restoreIncoming, unskipIncoming, bareSkips, forgetBareSkips } from '../incoming.js';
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
  toast(picked.length > 1 ? `Skipped ${picked.length}. They’re listed under Skipped.` : 'Skipped. It’s listed under Skipped if you want it back.', {
    actionLabel: 'Undo',
    action: () => flip(() => { restoreIncoming(picked); flush(); }),
  });
}

function unskip(keys) {
  flip(() => { unskipIncoming(keys); flush(); });
  toast(keys.length > 1 ? `${keys.length} back in Incoming` : 'Back in Incoming');
}

/** Look now, rather than waiting for the next automatic check. */
async function checkNow(btn) {
  if (btn) btn.disabled = true;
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
  } finally { if (btn) btn.disabled = false; }
  toast(said.join(' · ') || 'Nothing connected', { ms: said.some((s) => s.includes(':')) ? 9000 : 4000 });
}

function row(it, skipped = false) {
  const when = it.due ? fmtDate(it.due) + (it.time ? ` · ${it.time}` : '') : null;
  return el('div', { class: 'task inc-row' + (skipped ? ' skipped' : ''), dataset: { flip: 'in:' + it.id } },
    el('span', { class: 'inc-src', title: it.source === 'canvas' ? 'From Canvas' : 'Found in an email' }, icon(it.source === 'canvas' ? 'book' : 'mail')),
    el('div', { class: 't-body' },
      el('div', { class: 't-title' }, it.title),
      it.source === 'gmail'
        ? el('div', { class: 't-desc' }, `${it.from || 'An email'}: “${it.subject || ''}”${it.why ? ` · ${it.why}` : ''}`)
        : it.description ? el('div', { class: 't-desc' }, it.description) : null,
      el('div', { class: 't-meta' },
        when ? el('span', { class: 'mi due', 'data-tone': dateTone(it.due) }, icon('calendar'), when) : el('span', { class: 'mi' }, 'No date'),
        it.duration ? el('span', { class: 'mi' }, icon('clock'), fmtDur(it.duration)) : null,
        it.source === 'canvas' ? el('span', { class: 'mi' }, icon('hash'), it.course || 'Canvas') : null,
        it.link ? el('a', { class: 'mi', href: it.link, target: '_blank', rel: 'noopener' }, icon('link'), it.source === 'canvas' ? 'Open in Canvas' : 'Open email') : null)),
    el('div', { class: 'inc-act' }, skipped
      ? el('button', { class: 'btn sm ghost', onClick: () => unskip([it.key]) }, icon('undo'), 'Restore')
      : [el('button', { class: 'btn sm ghost', onClick: () => skip([it.id]) }, 'Skip'),
        el('button', { class: 'btn sm', onClick: () => accept([it.id]) }, icon('check'), 'Accept')]));
}

/** What was skipped, folded away at the bottom until it's wanted. */
function skippedSection() {
  const list = state.incoming.skippedItems;
  const bare = bareSkips().length;
  if (!list.length && !bare) return null;
  const open = state.ui.collapsed['inc:skipped'] === false;
  const toggle = () => flip(() => { state.ui.collapsed['inc:skipped'] = open; save(); flush(); });
  return el('div', { class: 'sec' + (open ? '' : ' collapsed') },
    el('div', {
      class: 'sec-head', dataset: { flip: 'h:inc:skipped' }, role: 'button', tabIndex: 0, 'aria-expanded': String(open), onClick: toggle,
      onKeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); toggle(); } },
    },
      el('span', { class: 'twisty' + (open ? ' open' : '') }, icon('chevronRight')),
      el('span', {}, 'Skipped'), el('span', { class: 'ct' }, String(list.length + bare)),
      el('span', { class: 'spacer' }),
      list.length > 1 ? el('button', { class: 'btn sm ghost', onClick: (e) => { e.stopPropagation(); unskip(list.map((x) => x.key)); } }, 'Restore all') : null),
    el('div', { class: 'sec-body' },
      ...list.map((it) => row(it, true)),
      bare ? el('div', { class: 'inc-bare' },
        el('span', {}, `${bare} skipped earlier ${bare === 1 ? 'isn’t' : 'aren’t'} listed here. Taskbook can look for ${bare === 1 ? 'it' : 'them'} again: an assignment still ahead comes back from Canvas, and an email from the last three days is read again.`),
        el('button', {
          class: 'btn sm ghost', onClick: (e) => { forgetBareSkips(); checkNow(e.currentTarget); },
        }, icon('refresh'), 'Look again')) : null));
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
    page.append(connected || state.incoming.skippedItems.length
      ? emptyState('check', 'Nothing waiting', 'New assignments and to-dos from your email show up here. Nothing becomes a task until you accept it.')
      : emptyState('incoming', 'Bring in work from elsewhere',
        'Connect Canvas to bring in your assignments, or Gmail to find the to-dos hiding in your email. Nothing becomes a task until you accept it here.',
        el('div', { class: 'flex' },
          el('button', { class: 'btn primary', onClick: () => openSettings('canvas') }, icon('book'), 'Connect Canvas'),
          el('button', { class: 'btn ghost', onClick: () => openSettings('email') }, icon('mail'), 'Connect Gmail'))));
    const sk = skippedSection();
    if (sk) page.append(sk);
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
      el('div', { class: 'sec-body' }, ...list.map((it) => row(it)))));
    if (source === 'gmail') {
      page.append(el('div', { class: 'hint inc-note' }, 'Assist read these emails and suggested the tasks. Emails can’t add or change anything by themselves, so check each one before you accept it.'));
    }
  }
  const sk = skippedSection();
  if (sk) page.append(sk);
}
