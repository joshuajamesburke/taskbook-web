/* ---------------------------------------------------------------
   nps.js — one question, once per account: how likely are you to
   recommend Taskbook, from 0 to 10. The usual measure of whether
   people would put their name to it, and a number, so it fits the
   rest of the usage counts.

   It waits for a third day of use, so the answer is about Taskbook
   rather than a first impression, and sits with the toasts like the
   time check-in. An answer or a dismissal ends it for good; a card
   that goes unnoticed comes back on a later day, three times at most.
   Nothing is asked when usage counts are off, since the answer would
   go nowhere. The days and the outcome are in settings, so they sync.
   --------------------------------------------------------------- */
import { $, el, icon } from '../util.js';
import { state, save, emit } from '../store.js';
import { count, counting } from '../metrics.js';
import { leave } from './motion.js';
import { toast } from './shell.js';

const ON_DAY = 3;   // by the third day of use they've planned, come back and used it: enough to judge it, early enough to still be here
const TRIES = 3;    // ignored this many times, it stops asking for good; a question that keeps coming back is a nag
const localDay = () => new Date().toDateString();

/** Count this as a day of use, once a day. */
export function noteActiveDay() {
  const s = state.settings;
  if (s.lastActiveDay === localDay()) return;
  s.lastActiveDay = localDay();
  s.activeDays = (s.activeDays || 0) + 1;
  save(); emit();
}

export function maybeAskRecommend({ force = false } = {}) {
  const s = state.settings;
  if (!force && (s.npsAsked || (s.activeDays || 0) < ON_DAY || s.npsShownDay === localDay())) return;
  if (!counting() || document.body.classList.contains('onboarding') || $('.toast.nudge')) return;
  s.npsShownDay = localDay();
  s.npsShown = (s.npsShown || 0) + 1;
  if (s.npsShown >= TRIES) s.npsAsked = true;           // the last time it will show, answered or not
  save(); emit();

  const node = el('div', { class: 'toast nudge nps', role: 'dialog', 'aria-label': 'How likely are you to recommend Taskbook?' });
  let timer = null;
  const close = () => { clearTimeout(timer); if (!node.classList.contains('leaving')) leave(node, { ms: 170, reflow: true }); };
  const settle = (score) => {
    s.npsAsked = true;
    save(); emit();
    count(score === null ? 'nps_dismissed' : `nps_${score}`);
    close();
    if (score !== null) toast('Thanks. That helps decide what to work on next.');
  };
  node.append(
    el('div', { class: 'nps-top' },
      el('span', { class: 'nudge-q' }, icon('star'), 'How likely are you to recommend Taskbook to a friend?'),
      el('button', { class: 'toast-dismiss', onClick: () => settle(null), title: 'Don’t ask', 'aria-label': 'Don’t ask' }, icon('x'))),
    el('div', { class: 'nps-scale' },
      ...Array.from({ length: 11 }, (_, n) => el('button', { class: 'toast-action nps-n', onClick: () => settle(n), 'aria-label': `${n} out of 10` }, String(n)))),
    el('div', { class: 'nps-ends', 'aria-hidden': 'true' }, el('span', {}, 'Not likely'), el('span', {}, 'Very likely')));
  $('#toasts').append(node);
  timer = setTimeout(close, 30000);
  node.addEventListener('mouseenter', () => clearTimeout(timer));
  node.addEventListener('mouseleave', () => { clearTimeout(timer); timer = setTimeout(close, 8000); });
}
