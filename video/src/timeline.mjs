/* ---------------------------------------------------------------
   timeline.mjs — the ad's beat grid, shared by the picture and the
   music (scripts/music.mjs), so every cut, press and wipe lands on
   the beat the soundtrack puts there. Plain ESM with no Remotion
   imports, because Node reads it too.

   120 BPM at 30 fps: a beat is 15 frames, a bar 60.
   --------------------------------------------------------------- */
export const FPS = 30;
export const BPM = 120;
export const BEAT = 60 / BPM;                 // seconds
export const BAR = 4 * BEAT;
export const BAR_F = Math.round(BAR * FPS);   // 60 frames
/** A wipe covers the last WIPE_F frames of a shot and uncovers the first WIPE_F of the next. */
export const WIPE_F = 8;

/** Shots in order, in bars. `from` is where an app shot starts on the app story's own clock (seconds). */
const PLAN = [
  { kind: 'intro', bars: 2 },
  { kind: 'card', card: 0, bars: 1 },
  { kind: 'app', from: 0, bars: 2 },
  { kind: 'card', card: 1, bars: 1 },
  { kind: 'app', from: 4, bars: 3 },
  { kind: 'card', card: 2, bars: 1 },
  { kind: 'app', from: 10, bars: 3 },
  { kind: 'card', card: 3, bars: 1 },
  { kind: 'app', from: 16, bars: 2 },
  { kind: 'card', card: 4, bars: 1 },
  { kind: 'breakdown', bars: 3 },
  { kind: 'end', bars: 3 },
];

let at = 0;
export const SHOTS = PLAN.map((s) => {
  const shot = { ...s, start: at, frames: s.bars * BAR_F };
  at += shot.frames;
  return shot;
});
export const TOTAL_F = at;
export const TOTAL_S = TOTAL_F / FPS;

/** Frames where a bar wipe hides the cut: into every card and into the end band. */
export const WIPES = SHOTS.filter((s) => s.kind === 'card' || s.kind === 'end').map((s) => ({
  frame: s.start,
  // ink bars into a lime card, lime bars into an ink one
  color: s.kind === 'card' && s.card % 2 === 0 ? 'ink' : 'lime',
}));

/** The app story's moments, in its own seconds (see AppStory.jsx). */
export const S = {
  type0: 0.05, type1: 1.6, send: 2.0, ask: 3.0,
  pick1: 4.5, pick2: 5.5, cont: 6.5, answer: 8.0,
  press: 12.0, run: 12.05, done: 12.5,
  undo: 18.0,
};
/** The /breakdown shot's moments, in its own seconds from its cut (see Breakdown.jsx): the / menu on the
    first offbeat, Tab on beat 3, Enter on 6, the steps from the next downbeat, and the pull back to the window. */
export const B = { slash: 0.25, tab: 1.0, ctx0: 1.1, ctx1: 2.3, run: 2.5, done: 3.0, wide: 4.5 };
/** Presses, for clicks on the soundtrack. */
export const PRESSES = [S.send, S.pick1, S.pick2, S.cont, S.press, S.undo];

/** The frame a moment of the app's story falls on, once everything else is cut in. */
export function frameOf(storyT) {
  for (const s of SHOTS) {
    if (s.kind === 'app' && storyT >= s.from && storyT < s.from + s.frames / FPS) return s.start + Math.round((storyT - s.from) * FPS);
  }
  return null;
}
/** The frames of the /breakdown shot's key presses (Tab and Enter). */
export const breakdownPresses = () => {
  const s = SHOTS.find((x) => x.kind === 'breakdown');
  return [B.tab, B.run].map((t) => s.start + Math.round(t * FPS));
};
