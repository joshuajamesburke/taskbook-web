# The landing page

**Files:** `index.html`, `styles/landing.css`, `src/landing/*.js`, `privacy.html`, `landing/og.jpg`

`/` is the marketing page and `/app` is the app. The landing page explains Taskbook before asking for an account.
Its demos are **the app's real CSS on DOM built to match the app's markup**, playing values taken from the app
itself. That is the promise behind it: what you see is what the app does.

## Routing between the two

```mermaid
flowchart TD
  V[visitor opens /] --> H{index.html head script:<br/>Supabase session in localStorage?}
  H -- yes, and no ?home --> APP["the app at /app"]
  H -- a sign-in or calendar callback came back here --> APP
  H -- no --> L[landing page]
  L -- Sign in --> SI["/app?signin: the gate"]
  L -- Get started --> TR["/app?try: a trial, straight into the guided start"]
  A[someone opens /app] --> AH{app.html head script:<br/>session, ?signin, ?try, or a callback?}
  AH -- no --> L
  AH -- yes --> APPX[the app]
```

`/?home` shows the landing page even to a signed-in user, so links from the app and the privacy page use it.

**Get started makes a trial** (an account with no details, see
[Accounts and sync](sync-and-accounts.md#trials-trying-it-before-signing-up)), so a visitor sees their own week planned
before anything is asked of them; the line under the buttons says so. A browser that has been signed in before, or a
trial that can't start, gets the gate instead.

## The one hard rule

**The landing must never import a store-backed module** (`store.js`, `sync.js`, anything in `ui/` except
`motion.js`). Loading one would run `save()` and could overwrite a visitor's saved tasks with an empty workspace.
`src/landing/kit.js` builds DOM that matches the app's markup instead. **When a component's markup or class names
change in the app, change `kit.js` with it**, or the page drifts away from the app.

## Truth in advertising

- Every value shown (counts, durations, schedules, parser pills) was taken from the app run against the demo
  workspace (`seed()` in `seed.js`; `taskbook.demo()` loads it in the console). Every string is the app's own.
- **The hero shows what Assist does every day** (`landing/hero.js`): in a Biology project's list, a syllabus PDF is
  dropped on Assist with "Add the assignments to Biology". Anything from a file waits for approval, so a Proposed
  card comes back; Apply puts four tasks in the list with their dates, and `/breakdown Research paper into 4 steps`,
  picked from the `/` menu, opens the paper's steps beneath it while the list slides up to show them. The sentences
  and the steps are a model's; the cards, their lines (`describe()` in chat.js), the breakdown's sentence
  (`runBreakdown`) and every row (`taskRow`) are the app's. Below 900 px the hero is the panel alone.
- **Planning the week is section 01** (`landing/week.js`, which was the hero until December 2026): a brain dump is
  typed into Assist, it asks two questions (the real question card), its change card makes the tasks, and Auto
  time-block fills next week's calendar. Like the hero it is the app's whole window and plays on a clock. The
  blocks are `planSchedule` run on that week with those busy times, so **a change to the scheduler means
  re-running it and updating `PLAN`.** Below 900 px it is the panel alone, and `/timeblock` is picked from the `/`
  menu.
- Why the change: the page sold Taskbook as a week planner, when most of what Assist is used for is filing work
  into projects, reading files and breaking tasks down. The hero now shows those, and time-blocking keeps its own
  section straight after it.
- The drag demo (`landing/board.js`) plays the same sequence as `ui/drag.js`, so change both together.

## The scroll engine (`landing/engine.js`)

Everything is a function of scroll position. One pass per frame reads `scrollY` and writes text, classes and CSS
custom properties, **never layout**, so a frame stays cheap however fast the page is scrolled.

| Width | Behaviour |
|---|---|
| ≥ 900 px | Each demo section is pinned. Its progress (0 to 1) is how far through its own height the reader has scrolled. |
| < 900 px | Nothing pins. Each demo plays once on a clock as it arrives. |
| Any width | The hero and Plan your week play on a clock once most of each is on screen, and again when it comes back. |
| Reduced motion | Every demo is drawn finished and nothing moves. **No scene may end on a half-faded state.** |

Demos are `aria-hidden` and `inert`: they are illustrations, not controls.

## Copy and assets

- Page copy has no em dashes.
- `privacy.html` shares `landing.css` (top bar, type, footer). Its claims were checked against the code, so it
  must change when data handling changes, and its date with it. It loads `landing/privacy.js` for its visit count
  and the "Stop counting this browser" switch.
- `landing/og.jpg` is the share image: the headline over the hero's finished demo, rendered at 1200×630 from the
  page itself with reduced motion, the top bar, eyebrow, lede and buttons hidden and the headline at 52 px on one
  line. Re-render it when the hero changes.
- `design/` (the designer's handoff) is local only: never committed, and kept out of deploys by `.assetsignore`.

## Alternatives considered

| Option | Why not |
|---|---|
| Screenshots or a video | They go stale with every UI change, can't adapt to dark mode or width, and are heavy. Live DOM in the app's own CSS stays current. |
| Importing the real app components | Store-backed modules would run `save()` on a visitor's browser. |
| A scroll-animation library | No dependencies. The engine is about 110 lines and writes only cheap properties. |
