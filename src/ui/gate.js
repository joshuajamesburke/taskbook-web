/* ---------------------------------------------------------------
   gate.js — the sign-in screen in front of the app. Taskbook needs an
   account, so until this browser holds a session this is all there is:
   Google's own button (the redirect flow behind it where the button
   can't run) or a one-time link by email. No passwords. Someone new
   who came here by Sign in is offered a trial instead (Get started's
   way in, /app?try), unless this browser has had an account.
   --------------------------------------------------------------- */
import { visitCount, isMember } from '../visit.js';
import { el, logoMark } from '../util.js';
import { renderGoogleButton, signInWithGoogle, signIn } from '../sync.js';
import { connectGcal } from '../gcal.js';
import { toast } from './shell.js';
import { enter, leave } from './motion.js';

let gate = null, status = null;

const dark = () => (document.documentElement.dataset.theme
  || (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light')) === 'dark';

function build(trial) {
  status = el('p', { class: 'gate-status', role: 'status' });

  const withCalendar = el('input', { type: 'checkbox' });
  const google = el('div', { class: 'gbtn' });
  const viaRedirect = () => el('button', {
    class: 'btn gate-google', onClick: () => { visitCount('gate_google'); signInWithGoogle().catch((e) => { visitCount('gate_error'); toast(`Google sign-in failed: ${e.message || e}`); }); },
  }, 'Continue with Google');
  renderGoogleButton(google, {
    dark: dark(),
    onSignedIn: () => { visitCount('gate_google'); if (withCalendar.checked) connectGcal().catch((e) => toast(`Calendar not connected: ${e.message}`)); },
  }).catch(() => google.replaceWith(viaRedirect()));

  const email = el('input', { class: 'inp', type: 'email', placeholder: 'you@example.com', autocomplete: 'email', spellcheck: 'false', 'aria-label': 'Email address' });
  const send = el('button', {
    class: 'btn primary', onClick: async () => {
      const v = email.value.trim();
      if (!v || !email.checkValidity()) { email.focus(); return; }
      send.disabled = true;
      try { await signIn(v); visitCount('gate_email'); say(`Link sent to ${v}. Open it in this browser to finish signing in.`); }
      catch (e) { visitCount('gate_error'); say(`Couldn’t send the link: ${e.message || e}`, true); }
      finally { send.disabled = false; }
    },
  }, 'Email me a link');
  email.addEventListener('keydown', (e) => { if (e.key === 'Enter') send.click(); });

  return el('div', { class: 'gate' },
    el('div', { class: 'gate-card' },
      el('a', { class: 'gate-brand', href: '/?home' }, logoMark(28), el('span', {}, 'Taskbook')),
      el('h1', { class: 'gate-title' }, 'Sign in to Taskbook'),
      el('p', { class: 'gate-lede' }, 'Your tasks are kept in your account, so they’re there on every device. New here? Signing in creates one.'),
      !trial || isMember() ? null : el('a', { class: 'gate-try', href: '/app?try' }, 'Or try it first, without an account'),
      google,
      el('label', { class: 'flex clickable gate-check' }, withCalendar, el('span', { class: 'small' }, 'Also connect my Google Calendar')),
      el('div', { class: 'gate-or' }, 'or'),
      el('div', { class: 'gate-row' }, email, send),
      status,
      el('p', { class: 'gate-foot' }, 'No password to remember. ',
        el('a', { href: '/privacy', target: '_blank', rel: 'noopener' }, 'Privacy'))));
}

function say(text, bad = false) {
  status.textContent = text;
  status.classList.toggle('bad', bad);
}

/** Put the gate up, or update its message if it already is. `trial: false` after one has just failed to start, so
    the screen doesn't offer the same dead end again. */
export function showGate({ note = '', error = '', trial = true } = {}) {
  if (!gate) { gate = build(trial); document.body.append(gate); enter(gate); visitCount('gate_view'); }
  if (error) say(error, true);
  else if (note) say(note);
}

export function hideGate() {
  if (!gate) return;
  leave(gate);
  gate = null;
}
