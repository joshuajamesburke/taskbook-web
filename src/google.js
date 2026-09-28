/* ---------------------------------------------------------------
   google.js — the one Google OAuth client, and the loader for
   Google's sign-in library. Shared by sync.js (identity) and
   gcal.js (calendar), which is why it lives on its own.
   --------------------------------------------------------------- */

/**
 * The OAuth client belongs to the app, not to each user — client ids are public, like the Supabase
 * key in sync.js. Filled in, nobody ever sees Google Cloud Console; empty, Settings falls back to
 * asking for one, which is only reasonable for a fork running on its own domain.
 */
export const GOOGLE_CLIENT_ID = '843481769133-bf61b3mum709ndrtek5l28qrba3g7vqv.apps.googleusercontent.com';

const GIS = 'https://accounts.google.com/gsi/client';

let loading = null;
/** Load Google's library ahead of the click: a popup is blocked if the click has gone stale. */
export function loadGoogle() {
  loading ||= new Promise((resolve, reject) => {
    if (window.google?.accounts) { resolve(window.google.accounts); return; }
    const s = document.createElement('script');
    s.src = GIS; s.async = true;
    s.onload = () => resolve(window.google.accounts);
    s.onerror = () => { loading = null; reject(new Error('could not load Google sign-in')); };
    document.head.append(s);
  });
  return loading;
}

/** Google wants the hash, Supabase wants the original — that pairing is what ties them together. */
export async function nonce() {
  const raw = crypto.randomUUID();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return { raw, hashed: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('') };
}
