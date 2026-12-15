/* ---------------------------------------------------------------
   clock.js — the day the ad happens on.

   The app words dates relative to today ("Thursday", "Tomorrow"),
   so the ad pins today, as tests/setup.mjs does for the test suite:
   Saturday 14 November 2026, someone planning the week ahead. Only a
   bare `new Date()` is pinned; Date.now() and every other form are
   left alone, so Remotion's own timing is untouched.
   --------------------------------------------------------------- */
const Real = Date;
const TODAY = new Real(2026, 10, 14, 10, 0).getTime();

class Pinned extends Real {
  constructor(...args) {
    super(...(args.length ? args : [TODAY]));
  }
  static now() {
    return Real.now();
  }
}

globalThis.Date = Pinned;
