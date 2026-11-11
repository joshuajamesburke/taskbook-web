/* Checks push.js against the worked example in RFC 8291 (section 5 and appendix A): with the RFC's salt and
   sender key, the encrypted body must come out byte for byte as printed there. Run: node worker/push.test.mjs */
import { encryptPush, unb64url, b64url } from './push.js';

const AS_PUBLIC = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
const AS_PRIVATE = 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';
const UA_PUBLIC = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const AUTH = 'BTBZMqHH6r4Tts7J_aSIgg';
const SALT = 'DGv6ra1nlYgDCS1FRnbzlw';
const HEADER = 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
const CIPHERTEXT = '8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ';

const pub = unb64url(AS_PUBLIC), EC = { name: 'ECDH', namedCurve: 'P-256' };
const jwk = { kty: 'EC', crv: 'P-256', x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33, 65)) };
const keys = {
  publicKey: await crypto.subtle.importKey('jwk', jwk, EC, true, []),
  privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: AS_PRIVATE }, EC, false, ['deriveBits']),
};
const got = await encryptPush({ p256dh: UA_PUBLIC, auth: AUTH }, 'When I grow up, I want to be a watermelon', { salt: unb64url(SALT), keys });
const want = new Uint8Array([...unb64url(HEADER), ...unb64url(CIPHERTEXT)]);
const same = got.length === want.length && got.every((b, i) => b === want[i]);
console.log(same ? 'ok: matches RFC 8291' : `MISMATCH\n got  ${b64url(got)}\n want ${b64url(want)}`);
process.exit(same ? 0 : 1);
