/* ---------------------------------------------------------------
   Attacking the server (worker/index.js) · adversarial, subsystem

   The Worker is the only code anyone on the internet can call
   directly, so these tests send what an attacker would: no sign-in,
   someone else's token, bots, requests from another site, made-up
   ids, text where numbers belong, paths that try to leave Canvas's
   read-only API, and files that aren't PDFs or images. Supabase,
   Canvas and Gemini are faked at the network edge; the routes run
   for real.
   --------------------------------------------------------------- */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../worker/index.js';

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
const VID = '3f2b8c1e-9a4d-4c2b-8e1f-0a1b2c3d4e5f';
const env = {
  SUPABASE_URL: 'https://db.test', SUPABASE_PUBLISHABLE_KEY: 'pub', SUPABASE_SERVICE_ROLE_KEY: 'svc', METRICS_SALT: 'pepper',
  METRICS_ADMINS: 'owner@example.com', GEMINI_API_KEY: 'gem', ASSETS: { fetch: () => new Response('asset') },
};
let calls, real, used;
beforeEach(() => {
  calls = [];
  used = 1;
  real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push({ u, body: init.body && typeof init.body === 'string' ? JSON.parse(init.body) : null });
    if (u.endsWith('/auth/v1/user')) {
      const a = new Headers(init.headers).get('authorization');
      if (a === 'Bearer alice') return Response.json({ id: 'aaaa-1111', email: 'alice@example.com' });
      if (a === 'Bearer owner') return Response.json({ id: 'bbbb-2222', email: 'Owner@Example.com' });
      if (a === 'Bearer trial') return Response.json({ id: 'cccc-3333', is_anonymous: true });
      return new Response('{}', { status: 401 });
    }
    if (u.includes('/rest/v1/rpc/bump_ai_usage')) return Response.json(used);
    if (u.includes('/rest/v1/metrics_daily?select')) return Response.json([]);
    if (u.includes('/rest/v1/')) return new Response(null, { status: 204 });
    if (u.startsWith('https://generativelanguage.googleapis.com/')) return Response.json({ candidates: [{ content: { parts: [{ text: '{"reply":"ok"}' }] } }] });
    return new Response('BEGIN:VCALENDAR\nEND:VCALENDAR');
  };
});
afterEach(() => { globalThis.fetch = real; });

const call = (path, { method = 'POST', body, token, headers = {}, e = env, cf } = {}) => {
  const req = new Request('https://taskbook.me' + path, {
    method, headers: { 'content-type': 'application/json', 'user-agent': UA, ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }),
  });
  if (cf) Object.defineProperty(req, 'cf', { value: cf });
  return worker.fetch(req, e, {});
};
const writes = () => calls.filter((c) => c.u.includes('bump_metrics'));
const reached = (host) => calls.some((c) => c.u.includes(host));

test('without a sign-in, every private route answers 401 and touches nothing', async () => {
  for (const path of ['/api/ai', '/api/metrics', '/api/metrics/forget', '/api/canvas/feed', '/api/canvas/api', '/api/gmail/token']) {
    const r = await call(path, { token: 'forged' });
    assert.ok([401, 501].includes(r.status), `${path} answered ${r.status}`);
  }
  assert.equal(calls.some((c) => !c.u.endsWith('/auth/v1/user')), false, 'nothing but the sign-in check was called');
});

// #region adversarial
test('usage counts keep only the listed numbers: no names, no text, no one else\'s code', async () => {
  const r = await call('/api/metrics', { token: 'alice', body: {
    counts: { ask: 2, 'Buy milk for Sarah': 1, ask_error: -4, drag: 1.5, open: 999999, cmd_week: '3', __proto__: { open: 5 } },
    snapshot: { browser: 'chrome', theme: '<script>alert(1)</script>', email: 'alice@example.com', tasks: '10-49', done_7: 12, notes: -1 },
  } });
  assert.equal(r.status, 200);
  const w = writes().at(0).body;
  assert.deepEqual(w.p_counts, { ask: 2, open: 5000 }, 'unknown names, negatives, fractions and strings dropped; a flood capped');
  assert.deepEqual(w.p_snapshot, { browser: 'chrome', tasks: '10-49', done_7: 12 });
  assert.equal(JSON.stringify(w).includes('alice'), false, 'the account is filed under a code, not its id or email');
});

test('visits: other sites, bots and made-up ids are refused', async () => {
  const send = (o) => call('/api/visit', { body: { vid: VID, counts: { lp_view: 1 } }, ...o });
  assert.equal((await send({ headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await send({ headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await (await send({ headers: { 'user-agent': 'Googlebot/2.1' } })).json()).bot, true);
  assert.equal((await call('/api/visit', { body: { vid: 'not-a-uuid', counts: { lp_view: 1 } } })).status, 400);
  assert.equal(writes().length, 0);
  await send({ headers: { origin: 'https://taskbook.me' }, cf: { country: 'US' }, body: { vid: VID, counts: { lp_view: 3, signup: 1, lp_sec_board: 999, ask: 4 }, snapshot: { country: 'FR', ref: 'Bad Tag!' } } });
  const w = writes().at(0).body;
  assert.deepEqual(w.p_counts, { lp_view: 3, signup: 1, lp_sec_board: 50 }, 'capped at 50, and account counters aren\'t visit counters');
  assert.deepEqual(w.p_snapshot, { country: 'US' }, 'the country is Cloudflare\'s, never the page\'s');
  assert.ok(w.p_pid.startsWith('v.') && !w.p_pid.includes(VID));
});
// #endregion

test('only the owner can read the rows, and the owner\'s own use is never counted', async () => {
  assert.equal((await call('/api/metrics/rows', { method: 'GET', token: 'alice' })).status, 403);
  assert.equal((await call('/api/metrics/rows', { method: 'GET', token: 'owner' })).status, 200);
  const before = writes().length;
  assert.equal((await (await call('/api/metrics', { token: 'owner', body: { counts: { ask: 1 } } })).json()).owner, true);
  assert.equal(writes().length, before);
});

test('the Canvas pass-through reaches only Canvas\'s read-only paths, over https', async () => {
  const api = (base, path) => call('/api/canvas/api', { token: 'alice', body: { base, path, token: 'canvas-token' } });
  for (const path of ['/api/v1/users/self/../../accounts/1/users', '/api/v1/courses/1/assignments/2/submissions', '/api/v1/conversations', '/login/oauth2/token', 'https://evil.example/']) {
    assert.equal((await api('https://school.instructure.com', path)).status, 400, path);
  }
  assert.equal((await api('http://school.instructure.com', '/api/v1/planner/items')).status, 400, 'plain http');
  assert.equal(reached('instructure'), false, 'none of those reached Canvas');
  const feed = (url) => call('/api/canvas/feed', { token: 'alice', body: { url } });
  for (const url of ['file:///etc/passwd', 'https://school.instructure.com/feeds/calendars/../../secret', 'javascript:alert(1)', 'https://evil.example/feeds/calendars/x.json']) {
    assert.equal((await feed(url)).status, 400, url);
  }
});

test('the shared assistant takes only PDFs and images, and only so much of them', async () => {
  const ask = (attachments) => call('/api/ai', { token: 'alice', body: { prompt: 'hi', attachments } });
  assert.equal((await ask([{ mimeType: 'text/html', data: 'PHNjcmlwdD4=' }])).status, 400);
  assert.equal((await ask([{ mimeType: 'application/x-msdownload', data: 'TVo=' }])).status, 400);
  assert.equal((await ask([{ mimeType: 'application/pdf', data: 'x'.repeat(15_000_000) }])).status, 413);
  assert.equal((await ask([{ mimeType: 'image/png', data: 'iVBORw0KGgo=' }])).status, 200);
});

test('without its secret, the metrics server records nothing (a fork is off by default)', async () => {
  assert.equal((await call('/api/metrics', { token: 'alice', body: { counts: { ask: 1 } }, e: { ...env, METRICS_SALT: undefined } })).status, 501);
  assert.equal(writes().length, 0);
});

test('a trial (an account with no details) gets a smaller Assist allowance, and is told that saving lifts it', async () => {
  used = 16;
  const trial = await call('/api/ai', { token: 'trial', body: { prompt: 'plan my week' } });
  assert.equal(trial.status, 429);
  const why = await trial.json();
  assert.equal(why.trial, true);
  assert.match(why.error, /save your work to an account for 25/);
  assert.equal(reached('generativelanguage'), false, 'the model was never called');
  const saved = await call('/api/ai', { token: 'alice', body: { prompt: 'plan my week' } });
  assert.equal(saved.status, 200, 'the same count is well inside a saved account’s 25');
  assert.equal((await saved.json()).limit, 25);
});

test('whoever runs Taskbook has no daily limit on Assist, and nobody else shares that', async () => {
  used = 500;
  const owner = await call('/api/ai', { token: 'owner', body: { prompt: 'plan my week' } });
  assert.equal(owner.status, 200);
  const got = await owner.json();
  assert.deepEqual([got.unlimited, got.limit, got.used], [true, null, 500], 'their calls are still counted');
  calls = [];
  // asking for it in the request changes nothing, and neither does a server with no owners listed
  const claim = { prompt: 'plan my week', unlimited: true, email: 'owner@example.com' };
  for (const token of ['alice', 'trial']) assert.equal((await call('/api/ai', { token, body: claim })).status, 429, token);
  for (const token of ['owner', 'trial']) {
    assert.equal((await call('/api/ai', { token, body: claim, e: { ...env, METRICS_ADMINS: undefined } })).status, 429, `${token}, no owners`);
  }
  assert.equal(reached('generativelanguage'), false, 'the model was never called');
});

test('trials nobody saved are cleared once a day, and only then', async () => {
  const tick = (iso) => worker.scheduled({ scheduledTime: Date.parse(iso) }, env, { waitUntil: () => {} });
  await tick('2026-11-12T04:16:00Z');
  await tick('2026-11-12T16:17:00Z');
  assert.equal(calls.some((c) => c.u.includes('delete_stale_trials')), false);
  await tick('2026-11-12T04:17:00Z');
  const del = calls.filter((c) => c.u.includes('/rest/v1/rpc/delete_stale_trials'));
  assert.equal(del.length, 1);
  assert.deepEqual(del[0].body, { p_days: 30 });
});
