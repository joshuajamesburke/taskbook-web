# Testing

**Files:** `tests/`, `worker/push.test.mjs`, `tests/coverage.mjs`, `tests/report.mjs`, `testing/` (generated,
committed). **Published:** <https://taskbook.me/testing/>

## Running

```bash
npm test           # every test, with Node's own runner (node:test); about 30 seconds
npm run coverage   # the same under c8 (fetched by npx), then rebuilds testing/
```

There are no dependencies here either. The runner is `node:test`, the browser is driven over the Chrome DevTools
protocol with Node's own `fetch` and `WebSocket`, and coverage uses c8 through `npx` only when asked for.

## Kinds of test

| Folder | Kind | What it covers |
|---|---|---|
| `tests/unit` | Unit | Pure logic: dates, quick add, recurrence, filters, the scheduler, plan review, projects, Incoming's queue, the tour, the metrics report |
| `tests/adversarial` | Adversarial | Hostile model output (made-up ids, impossible dates, a flood of actions, `__proto__` pollution), prompt injection from a document, 9,000 fuzzed inputs through the parsers, and attacks on the Worker's routes (no sign-in, made-up metric names, bots, Canvas paths outside the allow-list, oversized attachments) |
| `tests/subsystem` | Subsystem | Assist from request to tasks: the real `chat.js` and `llm.js` with the model faked at `fetch` |
| `tests/integration` | Integration | The real app in headless Chrome: the landing page through the guided start to a planned week, every screen of the demo workspace, the Todoist mirror both ways, Calendar, Gmail and Canvas, and files dropped on Assist |
| `worker/push.test.mjs` | Unit | Web Push encryption against RFC 8291's worked example |

Integration tests skip themselves where Chrome isn't installed (`CHROME_PATH` overrides the default macOS path).

## Fakes live at the edges

The goal is to run the app's own code untouched, and replace only what is outside it.

- **`tests/setup.mjs`** pins the clock to **Thursday 12 November 2026, 09:00 in Los Angeles**, so "tomorrow" and
  "next friday" have one right answer whatever day the suite runs. It also stands in for the browser globals the
  modules expect (`localStorage`, `document`, `requestAnimationFrame`…). Every Node test imports it first.
- **`tests/model.mjs`** replaces `fetch` for `api.anthropic.com` only. Each call answers with the next queued
  reply, and every request is kept for inspection, so a test can assert on the prompt as well as the outcome.
- **`tests/integration/browser.mjs`** serves the repository with `serve.mjs` and drives Chrome, intercepting the
  network:
  - `modelSays` queues the model's answers;
  - `serverSays` answers Taskbook's own `/api/*`;
  - `fakeHost` stands in for Todoist's and Google's APIs. A request to one with no stand-in gets a 503, so **no test
    reaches a real service**;
  - Supabase is blocked.

  `openApp()` returns helpers (`go`, `click`, `type`, `key`, `until`, `signIn`, `shot` for a screenshot…), plus
  `errors`, which collects console errors that a test can assert stayed empty.

## Coverage

The browser tests collect V8's precise coverage and, under c8, write it where c8 collects Node's. Code that only
ever runs in a page therefore counts too. The report covers `src/` only, because the Worker's source isn't
published.

`testing/` holds `index.html` (from `tests/report.mjs`), the line-by-line `coverage/` and `results.xml`. It is
generated and committed, and served as the course's coverage report. Each kind of test's example on that page is
cut from its file between `// #region <kind>` and `// #endregion`, **so keep those markers.**

## Rules

- **A bug fix gets a regression test that fails without it.** `tests/report.mjs` lists the bugs the suite has
  found, by the kind of test that found them.
- Test credentials only on localhost. The fake model key is `test-key-not-real`.
- Prefer driving the real UI in integration tests over calling module functions: the bugs worth catching are in
  the wiring.

## Alternatives considered

| Option | Why not |
|---|---|
| Jest or Vitest | A dependency, plus a transform layer the app doesn't otherwise need. `node:test` runs ES modules as written. |
| Playwright or Puppeteer | A large dependency that downloads its own browser. The DevTools protocol over a WebSocket takes about 160 lines. |
| Mocking modules (`store.js`, `llm.js`) | The interesting failures are in how modules work together. Faking at the network edge keeps every module real. |
| Running against a real model | Slow, costly and non-deterministic. Model behaviour is checked by adversarial tests of what Taskbook does with *any* output. |
