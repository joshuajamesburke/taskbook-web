/* ---------------------------------------------------------------
   EndCard.jsx — the landing page's closing band (landing/cta.js), as
   the last shot: the frame is the mark's ink tile, its two lime bars
   run across it, and the check draws itself into the cut-out. Drawn
   to the mark's own 24-unit grid, as the band is: bars 4 thick with 2
   between, cut by a circle of radius 8 in the tile's colour.
   --------------------------------------------------------------- */
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { C, FONT } from './brand.js';
import { seg, arrive, spring, fix } from './motion.js';
import { BEAT } from './timeline.mjs';

const U = 22;                       // one grid unit, in pixels
const TOP = 150;                    // the motif's top edge

export function EndCard() {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  // on the beat (timeline.mjs, 0.5s): bars as the wipe clears, the check on beat 2, the lines on 3 and 4,
  // "start" lit on the next downbeat, the address after it, and the last chord's hit punches the whole frame
  const bar = (at) => fix(spring(seg(t, at, at + 0.45)), 4);
  const check = seg(t, BEAT, BEAT + 0.25);
  const copy = (at) => {
    const k = arrive(seg(t, at, at + 0.22));
    return { opacity: t >= at ? 1 : 0, scale: fix(1.14 - 0.14 * k, 4), translate: `0 ${fix(10 * (1 - k))}px` };
  };
  const lit = arrive(seg(t, 4 * BEAT, 4 * BEAT + 0.22));
  const last = t < 8 * BEAT ? 0 : Math.exp(-(t - 8 * BEAT) / 0.18);

  return (
    <AbsoluteFill className="tb-video" style={{ background: C.ink, scale: fix(1 + 0.03 * last + 0.02 * seg(t, 0, 6), 4) }}>
      {[3, 9].map((y, i) => (
        <div key={y} style={{
          position: 'absolute', left: 0, right: 0, top: TOP + y * U, height: 4 * U, background: C.lime,
          transformOrigin: '0 50%', scale: `${bar(0.2 + i * 0.07)} 1`,
        }} />
      ))}
      <svg viewBox="6 4 16 16" width={16 * U} height={16 * U}
        style={{ position: 'absolute', top: TOP, left: 960 - 8 * U, overflow: 'visible' }}>
        <circle cx="14" cy="12" r="8" fill={C.ink} />
        <path d="M9.5 12l3 3L18 9.5" pathLength="1" fill="none" stroke={C.lime} strokeWidth="2"
          strokeLinecap="round" strokeLinejoin="round" strokeDasharray="1 2"
          strokeDashoffset={fix(1 - arrive(check), 4)} opacity={check > 0 ? 1 : 0} />
      </svg>

      <div style={{ position: 'absolute', left: 0, right: 0, top: TOP + 16 * U + 70, textAlign: 'center' }}>
        <h1 style={{
          margin: 0, fontFamily: FONT.display, fontWeight: 800, fontSize: 92, lineHeight: 1.02,
          letterSpacing: '-0.041em', fontVariationSettings: '"opsz" 12', color: C.nightText,
        }}>
          <div style={copy(2 * BEAT)}>Hand it anything.</div>
          <div style={copy(3 * BEAT)}>
            Get back tasks you can{' '}
            <span style={{ position: 'relative', display: 'inline-block', padding: '0 .14em' }}>
              <span style={{
                position: 'absolute', inset: '.06em 0 .02em', borderRadius: '.14em', background: C.lime,
                transformOrigin: '0 50%', scale: `${fix(lit, 4)} 1`,
              }} />
              <span style={{ position: 'relative', color: lit > 0.5 ? C.ink : C.nightText }}>start</span>
            </span>.
          </div>
        </h1>
        <div style={{
          ...copy(5 * BEAT), marginTop: 44, display: 'flex', justifyContent: 'center', alignItems: 'baseline', gap: 28,
          fontFamily: FONT.mono, fontSize: 30, lineHeight: '40px',
        }}>
          <span style={{ color: C.nightText }}>taskbook.me</span>
          <span style={{ color: C.nightMuted, fontFamily: FONT.ui, fontSize: 26 }}>Try it without an account.</span>
        </div>
      </div>
    </AbsoluteFill>
  );
}
