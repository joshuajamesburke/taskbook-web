/* ---------------------------------------------------------------
   save.js — saving a trial. Get started makes an account with no
   details (a trial, sync.js), so a visitor sees their own week planned
   before anything is asked of them. This is the asking: Google's
   button, or an emailed link. Both add to the same account, so the
   work stays where it is and nothing is copied anywhere.

   Asked at the moment it is worth most, under the plan the guided
   start just made; after that a card in the sidebar and Settings →
   Sync hold the same block, and nothing nags.
   --------------------------------------------------------------- */
import { el, keep } from '../util.js';
import { renderGoogleButton, saveWithEmail, isTrial, onSyncChange, sync } from '../sync.js';
import { visitCount } from '../visit.js';
import { emit } from '../store.js';
import { modal, toast } from './shell.js';

const dark = () => (document.documentElement.dataset.theme
  || (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light')) === 'dark';

/** Google's button, or an address to send a link to, with a line saying what happened. `onSaved` runs when Google
    has finished; an emailed link finishes later, when it is opened. */
export function saveBlock({ onSaved } = {}) {
  const status = el('p', { class: 'gate-status', role: 'status' });
  const say = (text, bad = false) => { status.textContent = text; status.classList.toggle('bad', bad); };

  const google = el('div', { class: 'gbtn' });
  renderGoogleButton(google, { dark: dark(), onSignedIn: () => { visitCount('save_google'); onSaved?.(); } })
    .catch(() => google.replaceWith(el('p', { class: 'hint' }, 'Google’s button can’t load here. Use an email link instead.')));

  // kept, because the guided start and Settings redraw while someone may be typing here
  const email = keep(el('input', { class: 'inp', type: 'email', placeholder: 'you@example.com', autocomplete: 'email', spellcheck: 'false', 'aria-label': 'Email address' }), 'save-email');
  // outlined, not lime: Google's button leads, and wherever this sits there is already one primary action nearby
  const send = el('button', {
    class: 'btn ghost', type: 'button', onClick: async () => {
      const v = email.value.trim();
      if (!v || !email.checkValidity()) { email.focus(); return; }
      send.disabled = true;
      try {
        const how = await saveWithEmail(v);
        visitCount('save_email');
        say(how === 'existing'
          ? `${v} already has a Taskbook account, so we sent a sign-in link. Open it in this browser, then choose which copy to keep.`
          : `Link sent to ${v}. Open it in this browser to save. Everything stays here in the meantime.`);
      } catch (e) { say(`Couldn’t send the link: ${e.message || e}`, true); }
      finally { send.disabled = false; }
    },
  }, 'Email me a link');
  email.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send.click(); } });

  return el('div', { class: 'save' }, google, el('div', { class: 'gate-or' }, 'or'), el('div', { class: 'gate-row' }, email, send), status);
}

/** The same, as a dialog: from the sidebar card, or anywhere a trial runs into what saving gives. */
export function openSave() {
  if (!isTrial()) return;
  visitCount('save_shown');
  const m = modal({
    title: 'Save your work',
    body: el('div', { class: 'save-dialog' },
      el('p', { class: 'dialog-text' }, 'You’re trying Taskbook without an account, so your tasks are only in this browser. Save them to an account to keep them, open them on your other devices, and get 25 Assist requests a day instead of 15. There’s no password.'),
      saveBlock({ onSaved: () => m.close() })),
    footer: [el('button', { class: 'btn ghost', onClick: () => m.close() }, 'Not now')],
  });
}

/** While a trial lasts: a short card at the top of the sidebar. */
export function saveCard() {
  if (!isTrial()) return null;
  return el('div', { class: 'sb-save', role: 'group', 'aria-label': 'Save your work' },
    el('div', { class: 'sbs-t' }, 'You’re trying Taskbook'),
    el('p', { class: 'sbs-p' }, 'Your tasks are only in this browser until you save them to an account.'),
    el('button', { class: 'btn ghost sm', type: 'button', onClick: openSave }, 'Save my work'));
}

/** Redraw when a trial begins or ends, since sign-in changes don't on their own and the sidebar's card goes with it.
    And say so when a trial has been saved, however it happened: Google here, or an emailed link, which opens a new
    page that never saw the trial (sync.saved is how it knows). */
export function watchSaves() {
  let said = false, trial = isTrial();
  onSyncChange(() => {
    if (isTrial() !== trial) { trial = isTrial(); emit(); }
    if (said || !sync.saved || !sync.user || isTrial()) return;
    said = true;
    // switched: into an account that already existed, where they may have chosen its copy over the trial's
    toast(sync.saved === 'switched' ? 'Signed in to your account.' : 'Saved. Your work is in your account now.');
  });
}
