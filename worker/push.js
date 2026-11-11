/* ---------------------------------------------------------------
   worker/push.js — Web Push with nothing but WebCrypto: the VAPID
   token that says who is sending (RFC 8292) and the aes128gcm
   encryption every push service requires of a message with a body
   (RFC 8291). No library, because the Worker has no dependencies.

   Kept apart from index.js so it can be run under Node against the
   RFC's own test vector (worker/push.test.mjs).
   --------------------------------------------------------------- */
const enc = new TextEncoder();
export const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64url = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const EC = { name: 'ECDH', namedCurve: 'P-256' };

async function hkdf(salt, ikm, info, bits) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bits));
}

/**
 * The encrypted body for one subscription. `sub` is {p256dh, auth} as the browser gave them (base64url).
 * `fixed` ({salt, keys}) exists only so the test can replay the RFC's example; real sends are random.
 */
export async function encryptPush(sub, text, fixed = {}) {
  const ua = unb64url(sub.p256dh), auth = unb64url(sub.auth);
  const salt = fixed.salt || crypto.getRandomValues(new Uint8Array(16));
  const keys = fixed.keys || await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  const as = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const theirs = await crypto.subtle.importKey('raw', ua, EC, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, keys.privateKey, 256));

  const ikm = await hkdf(auth, secret, concat(enc.encode('WebPush: info\0'), ua, as), 256);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 128);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 96);

  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  // 0x02 marks the last (here, only) record
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(enc.encode(text), new Uint8Array([2]))));
  const head = new Uint8Array(21);
  head.set(salt);
  new DataView(head.buffer).setUint32(16, 4096);   // record size
  head[20] = as.length;
  return concat(head, as, sealed);
}

/* One token per push service, reused until it is close to expiring: signing is the costly part of a send. */
const tokens = new Map();
async function vapidToken(env, audience) {
  const now = Math.floor(Date.now() / 1000), had = tokens.get(audience);
  if (had && had.exp - now > 600) return had.jwt;
  const pub = unb64url(env.VAPID_PUBLIC_KEY);      // 0x04 ‖ x ‖ y
  const key = await crypto.subtle.importKey('jwk', {
    kty: 'EC', crv: 'P-256', d: env.VAPID_PRIVATE_KEY, x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33, 65)),
  }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const exp = now + 12 * 3600;
  const part = (o) => b64url(enc.encode(JSON.stringify(o)));
  const body = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: audience, exp, sub: env.VAPID_SUBJECT || 'https://taskbook.me' })}`;
  const jwt = `${body}.${b64url(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(body)))}`;
  tokens.set(audience, { jwt, exp });
  return jwt;
}

/** Send one message. Resolves to the push service's status: 201 delivered to it, 404/410 the subscription is gone. */
export async function sendPush(env, sub, payload, ttl = 900) {
  const jwt = await vapidToken(env, new URL(sub.endpoint).origin);
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`,
      'content-encoding': 'aes128gcm',
      'content-type': 'application/octet-stream',
      ttl: String(ttl),            // a reminder that can't be delivered within this long is dropped, not shown late
      urgency: 'high',
    },
    body: await encryptPush(sub, JSON.stringify(payload)),
  });
  return res.status;
}
