/* ---------------------------------------------------------------
   landing/sync.js — 06 Sync: what crosses to Google Calendar and to
   Todoist, and what comes back.

   The Taskbook side of each pair is the app itself: a Day view column
   and the Inbox list. The other side is a plain stand-in, no logos or
   borrowed styling, showing only what the integration really moves.
   Google gets each time block as an event in a calendar named
   Taskbook, and gives back nothing but busy times, which arrive as an
   untitled Busy block. Todoist mirrors the projects you tick (here the
   Inbox, which maps onto Todoist's own): a task added there comes in,
   and one finished here is closed there.
   --------------------------------------------------------------- */
import { el, icon, addDays, startOfWeek, parseYmd, today, DOW } from '../util.js';
import { scene, onResize, seg, ease, fix } from './engine.js';
import { weekGrid, taskRow } from './kit.js';

const sec = document.getElementById('sync');
const [gPair, tPair] = sec.querySelectorAll('.lp-syncpair');
const TUE = addDays(startOfWeek(today(), 1), 8);
const dayName = `${DOW[parseYmd(TUE).getDay()]} ${parseYmd(TUE).getDate()}`;
const hm = (h, m = 0) => h * 60 + m;
const H0 = 9, H1 = 13;

/* ------------------------------ Google Calendar ------------------------------ */
const wk = weekGrid({ days: [TUE], h0: H0, h1: H1 });
wk.layers[0].append(wk.block(hm(9), hm(10, 30), 'Write onboarding copy', 2));
const busy = wk.busy(hm(11), hm(12));
wk.layers[0].append(busy);
const tbDay = el('div', { class: 'lp-app lp-dayview' }, el('div', { class: 'cal page wide lp-calpage' }, wk.grid));
wk.drawHeads([90]);                                          // Busy time isn't counted against the day, only blocks are

const HOUR = 38;                                             // the stand-in's scale, matched to the zoomed Day view
const gEvent = (s, e, title, sub, kind) => el('div', { class: 'lp-gev ' + kind, style: { top: (s - H0 * 60) / 60 * HOUR + 'px', height: (e - s) / 60 * HOUR - 3 + 'px' } },
  el('b', {}, title), el('span', {}, sub));
const pushed = gEvent(hm(9), hm(10, 30), 'Write onboarding copy', 'Taskbook', 'mine');
const gHours = el('div', { class: 'lp-ghours' },
  ...Array.from({ length: H1 - H0 }, (_, i) => el('div', { class: 'lp-ghour', style: { top: i * HOUR + 'px' } }, `${((H0 + i) % 12) || 12}${H0 + i < 12 ? 'am' : 'pm'}`)),
  pushed, gEvent(hm(11), hm(12), 'Design review with Maya', '11 – 12pm', 'theirs'));
const gHead = el('div', { class: 'lp-ghead' });
const spin = (n) => el('div', { class: 'lp-syncicon' }, n);
const gSpin = spin(icon('refresh'));
gPair.append(
  el('div', { class: 'lp-side' }, el('div', { class: 'lp-sidelabel' }, el('b', {}, 'Taskbook'), el('span', {}, dayName)),
    el('div', { class: 'lp-window lp-appframe lp-mini' }, tbDay)),
  gSpin,
  el('div', { class: 'lp-side' }, el('div', { class: 'lp-sidelabel' }, el('b', {}, 'Google Calendar'), el('span', {}, dayName)),
    el('div', { class: 'lp-other' }, gHead, gHours)));

/* ------------------------------ Todoist ------------------------------ */
const INBOX = [
  { title: 'Reply to Sam about the contract', priority: 2, due: { date: today() }, duration: 15, labels: ['email'] },
  { title: 'Follow up on the invoice', priority: 3, labels: ['waiting'] },
  { title: 'Sort out the expenses', priority: 4 },
];
const DANA = { title: 'Send Dana the Q3 numbers', priority: 4 };
const tbRows = INBOX.map(taskRow);
const reply = tbRows[0];
const replyWrap = el('div', { class: 'lp-land' }, reply);
const danaWrap = el('div', { class: 'lp-land' }, taskRow(DANA));
const tbList = el('div', { class: 'lp-app lp-inbox' }, el('div', { class: 'sec-body' }, replyWrap, tbRows[1], tbRows[2], danaWrap));

const tdRow = (title, meta) => el('div', { class: 'lp-trow' }, el('span', { class: 'lp-tcheck' }, icon('check')),
  el('div', {}, el('div', { class: 'lp-ttitle' }, title), meta ? el('div', { class: 'lp-tmeta' }, meta) : null));
const tdReply = tdRow('Reply to Sam about the contract', 'Today');
const tdReplyWrap = el('div', { class: 'lp-land' }, tdReply);
const tSpin = spin(icon('refresh'));
tPair.append(
  el('div', { class: 'lp-side' }, el('div', { class: 'lp-sidelabel' }, el('b', {}, 'Taskbook · Inbox')),
    el('div', { class: 'lp-window lp-appframe lp-mini lp-listframe' }, tbList)),
  tSpin,
  el('div', { class: 'lp-side' }, el('div', { class: 'lp-sidelabel' }, el('b', {}, 'Todoist · Inbox')),
    el('div', { class: 'lp-other lp-tlist' }, tdReplyWrap, tdRow('Follow up on the invoice'), tdRow('Sort out the expenses'), tdRow('Send Dana the Q3 numbers'))));

/* ------------------------------ sizing ------------------------------ */
let z = 0.78, hReply = 0, hDana = 0, hTd = 0;
onResize(() => {
  tbDay.style.zoom = z; tbList.style.zoom = z;
  const top = wk.measure().top;
  gHead.style.height = top * z + 'px';                      // hours line up with the Day view's, below its header
  hReply = reply.offsetHeight; hDana = danaWrap.firstChild.offsetHeight; hTd = tdReply.offsetHeight;
});

/* ------------------------------ the scene ------------------------------ */
// Each card is its own scene, so on a phone, where they stack, each plays as it arrives.
scene(sec, (p) => {
  // Google: the block appears there (0.08–0.3); the meeting comes back as Busy (0.4–0.6)
  const out = ease(seg(p, 0.08, 0.3));
  pushed.style.opacity = fix(out);
  pushed.style.transform = `translateX(${fix(-16 * (1 - out))}px)`;
  const back = ease(seg(p, 0.4, 0.6));
  busy.style.opacity = fix(back);
  busy.style.transform = `translateX(${fix(16 * (1 - back))}px)`;
  gPair.querySelector('.lp-syncicon').firstChild.style.transform = `rotate(${fix(p * 540)}deg)`;
}, { dur: 3600, cue: gPair });

scene(sec, (p) => {
  // Todoist: Dana comes in (0.15–0.35); Reply to Sam is finished here at 0.55, its row leaves after the
  // beat, and Todoist closes its copy at 0.72
  const dana = ease(seg(p, 0.15, 0.35));
  danaWrap.style.height = hDana ? fix(hDana * dana, 1) + 'px' : '';
  danaWrap.style.opacity = fix(dana);
  const ticked = p >= 0.55;
  reply.classList.toggle('completing', ticked);
  reply.querySelector('.check').classList.toggle('on', ticked);
  const gone = ease(seg(p, 0.62, 0.72));
  replyWrap.style.height = hReply ? fix(hReply * (1 - gone), 1) + 'px' : '';
  replyWrap.style.opacity = fix(1 - seg(p, 0.62, 0.68));
  const closed = p >= 0.72;
  tdReply.classList.toggle('done', closed);
  const tdGone = ease(seg(p, 0.78, 0.88));
  tdReplyWrap.style.height = hTd ? fix(hTd * (1 - tdGone), 1) + 'px' : '';
  tdReplyWrap.style.opacity = fix(1 - seg(p, 0.78, 0.84));

  tSpin.firstChild.style.transform = `rotate(${fix(p * 540)}deg)`;
}, { dur: 4400, cue: tPair });
