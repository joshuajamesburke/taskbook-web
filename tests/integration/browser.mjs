/* ---------------------------------------------------------------
   tests/integration/browser.mjs — the real app in a real browser.

   Serves the repository with serve.mjs, as `npm start` does, and drives
   headless Chrome over the DevTools protocol (no library: Node's own
   fetch and WebSocket). The network edge is faked by intercepting
   requests: the Claude API answers from a queue, Taskbook's own /api/*
   answers "ok" (or what a test says) and records what was sent, a test
   can stand in for Todoist, Google Calendar and Gmail, and Supabase is
   blocked, unless a test asks to stand in for it too (openApp({ supabase:
   true }), the trial's tests).

   It also records which lines of the app's code the browser ran
   (V8's precise coverage) and, when the suite runs under c8, writes
   them where c8 collects Node's own, so the report covers the code
   that only ever runs in a browser.
   --------------------------------------------------------------- */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(import.meta.dirname, '../..');
export const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export const hasChrome = () => existsSync(CHROME);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// the services a test can stand in for; anything sent to one with no stand-in is answered 503, so no test reaches the real one
const FAKEABLE = ['api.todoist.com', 'www.googleapis.com', 'gmail.googleapis.com'];
export const SUPABASE = 'vzgfjwswkotvvykwiqzd.supabase.co';
const freePort = () => new Promise((ok) => { const s = createServer().listen(0, () => { const { port } = s.address(); s.close(() => ok(port)); }); });

export async function openApp({ width = 1280, height = 860, supabase = false } = {}) {
  const port = await freePort(), cdpPort = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [join(ROOT, 'serve.mjs'), String(port)], { stdio: 'ignore' });
  const profile = await mkdtemp(join(tmpdir(), 'taskbook-test-'));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`, '--disable-web-security',
    '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', `--window-size=${width},${height}`, 'about:blank'], { stdio: 'ignore' });

  let target;
  for (let i = 0; i < 100 && !target; i++) {
    try { target = (await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()).find((t) => t.type === 'page'); } catch { await sleep(100); }
  }
  for (let i = 0; i < 100; i++) { try { await fetch(origin + '/privacy'); break; } catch { await sleep(100); } }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));

  let id = 0;
  const pending = new Map(), errors = [], sent = [], model = [], prompts = [], routes = new Map(), hosts = new Map();
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const answer = (requestId, body, status = 200) => send('Fetch.fulfillRequest', {
    requestId, responseCode: status,
    responseHeaders: [{ name: 'content-type', value: 'application/json' }, { name: 'access-control-allow-origin', value: '*' }],
    body: Buffer.from(JSON.stringify(body)).toString('base64'),
  });
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description?.split('\n').at(0) || m.params.exceptionDetails.text);
    if (m.method !== 'Fetch.requestPaused') return;
    const { request, requestId } = m.params, url = new URL(request.url);
    if (url.hostname === 'api.anthropic.com') {
      // a real model takes a moment, which is what lets the "thinking" screens be seen
      prompts.push(JSON.parse(request.postData || '{}'));
      const next = model.shift() || { reply: 'ok', actions: [] };
      setTimeout(() => answer(requestId, { content: [{ type: 'text', text: JSON.stringify(next) }], stop_reason: 'end_turn' }), 400);
      return;
    }
    if (hosts.has(url.hostname)) {
      const r = hosts.get(url.hostname)({ method: request.method, path: url.pathname, query: url.searchParams, body: request.postData || '', headers: request.headers });
      answer(requestId, r.body, r.status || 200);
      return;
    }
    if (url.origin !== origin) { answer(requestId, { error: 'no fake for ' + url.hostname }, 503); return; }
    sent.push({ path: url.pathname, body: request.postData || '' });
    const route = routes.get(url.pathname);
    const r = typeof route === 'function' ? route(JSON.parse(request.postData || '{}')) : route;
    if (r) answer(requestId, r.body, r.status || 200);
    else answer(requestId, { ok: true });
  });

  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'evaluation failed');
    return r.result?.result?.value;
  };
  const until = async (expression, ms = 10000) => {
    for (let t = 0; t < ms; t += 100) { if (await ev(expression).catch(() => false)) return true; await sleep(100); }
    throw new Error(`timed out waiting for: ${expression}`);
  };

  // what the browser has run since the last call, filed under the source files it came from
  const covered = [];
  const takeCoverage = async () => {
    const r = await send('Profiler.takePreciseCoverage');
    for (const s of r.result?.result || []) {
      const u = s.url && new URL(s.url, origin);
      if (!u || u.origin !== origin || !/^\/(src\/.*|sw)\.js$/.test(u.pathname)) continue;
      covered.push({ ...s, url: pathToFileURL(join(ROOT, u.pathname)).href });
    }
  };

  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Profiler.enable');
  await send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
  await send('Network.setBlockedURLs', { urls: [...(supabase ? [] : ['*supabase.co*']), '*accounts.google.com*'] });
  await send('Fetch.enable', { patterns: [...['api.anthropic.com', ...FAKEABLE, ...(supabase ? [SUPABASE] : [])].map((h) => ({ urlPattern: `https://${h}/*` })), { urlPattern: origin + '/api/*' }] });

  return {
    origin, ev, until, errors, sent, sleep,
    /** Every request the model was sent, in order. */
    prompts,
    /** Queue the model's next answers, in order. */
    modelSays: (...answers) => model.push(...answers),
    /** What Taskbook's own /api/<path> answers from now on, in place of { ok: true }: a body, or a function of the request's body returning { body, status }. */
    serverSays: (path, body, status = 200) => routes.set(path, typeof body === 'function' ? body : { body, status }),
    /** Answer another service's requests (one of FAKEABLE) with `handle({ method, path, query, body, headers })` → { body, status }. */
    fakeHost: (hostname, handle) => hosts.set(hostname, handle),
    /** Open a page and wait until it has loaded, scripts and all: with several browsers running at once, a page's HTML
        can be up well before its modules have run, and coverage taken then misses them. */
    async go(path) {
      await takeCoverage(); await send('Page.navigate', { url: origin + path }); await sleep(300);
      for (let t = 0; t < 10000; t += 100) { if (await ev("document.readyState === 'complete'").catch(() => false)) break; await sleep(100); }
    },
    /** Click the first element matching `selector` whose text includes `text`. */
    async click(selector, text = '') {
      await takeCoverage();                                // a click can leave the page, and its coverage with it
      const ok = await ev(`(() => { const n = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.textContent.includes(${JSON.stringify(text)})); if (!n) return false; n.click(); return true; })()`);
      if (!ok) throw new Error(`nothing to click: ${selector} "${text}"`);
    },
    /** Type into a field the way input events arrive from a keyboard. */
    async type(selector, text) {
      await ev(`(() => { const n = document.querySelector(${JSON.stringify(selector)}); n.focus(); n.value = ${JSON.stringify(text)}; n.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    },
    async key(selector, key) {
      await ev(`(() => { const n = ${selector ? `document.querySelector(${JSON.stringify(selector)})` : 'document.body'}; n.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true })); return true; })()`);
    },
    /** A signed-in session in this browser's storage, as Supabase leaves one. */
    async signIn(email = 'new-student@example.com') {
      const session = { access_token: 'test', refresh_token: 'test', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: '00000000-0000-0000-0000-000000000000', email, aud: 'authenticated', created_at: new Date().toISOString(), app_metadata: { provider: 'google' } } };
      await ev(`localStorage.setItem('sb-vzgfjwswkotvvykwiqzd-auth-token', ${JSON.stringify(JSON.stringify(session))}); true`);
    },
    /** A picture of the page, for looking at a change by eye. */
    async shot(file) {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      await writeFile(file, Buffer.from(r.result.data, 'base64'));
    },
    async close() {
      await takeCoverage().catch(() => {});
      if (process.env.NODE_V8_COVERAGE && covered.length) {
        await writeFile(join(process.env.NODE_V8_COVERAGE, `coverage-browser-${process.pid}-${Date.now()}.json`), JSON.stringify({ result: covered }));
      }
      ws.close(); chrome.kill(); server.kill();
      await rm(profile, { recursive: true, force: true }).catch(() => {});
    },
  };
}
