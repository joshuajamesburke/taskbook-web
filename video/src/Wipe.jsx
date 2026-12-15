/* ---------------------------------------------------------------
   Wipe.jsx — the cut between shots, made of the mark: its two ruled
   bars run in from the left across the whole frame, the cut happens
   behind them, and they run on out to the right. The thin slit
   between them shows the shot changing underneath. Laid over the
   edit, WIPE_F frames each side of a cut.
   --------------------------------------------------------------- */
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { C } from './brand.js';
import { seg, fix } from './motion.js';
import { Easing } from 'remotion';
import { WIPE_F } from './timeline.mjs';

const inn = Easing.bezier(0.7, 0, 0.84, 0);     // accelerates into the cut
const out = Easing.bezier(0.16, 1, 0.3, 1);     // flies off after it

export function Wipe({ color }) {
  const f = useCurrentFrame();
  const fill = color === 'ink' ? C.ink : C.lime;
  const bar = (lag, top, height) => {
    const cover = inn(seg(f, lag, WIPE_F));
    const gone = out(seg(f, WIPE_F + lag, 2 * WIPE_F + lag));
    // the left edge chases the right one: in, the right edge sweeps across; out, the left edge follows it off
    const right = cover, left = gone;
    return (
      <div style={{
        position: 'absolute', top, height, left: `${fix(left * 100)}%`, width: `${fix(Math.max(0, right - left) * 100)}%`,
        background: fill,
      }} />
    );
  };
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      {bar(0, 0, 524)}
      {bar(1.5, 556, 524)}
    </AbsoluteFill>
  );
}
