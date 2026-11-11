/* Makes the key pair the Worker signs reminder pushes with. Run once: node worker/vapid.mjs
   then store each line with `npx wrangler secret put <NAME>`. Keep the private one out of the repo. */
const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
const b64url = (bytes) => Buffer.from(bytes).toString('base64url');
console.log('VAPID_PUBLIC_KEY ', b64url(await crypto.subtle.exportKey('raw', publicKey)));
console.log('VAPID_PRIVATE_KEY', (await crypto.subtle.exportKey('jwk', privateKey)).d);
