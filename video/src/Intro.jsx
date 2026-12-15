/* ---------------------------------------------------------------
   Intro.jsx — the cold open: the week as it comes out of someone's
   head, written onto a ruled page one thought per beat.

   The ruled lines are the mark's (two ruled lines, a notebook page),
   drawn across first; each fragment of the brain dump that Assist is
   about to be handed lands on its line with the beat's hit. On the
   last two beats the page tilts toward the viewer, and the bar wipe
   takes it away on the drop.
   --------------------------------------------------------------- */
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { C, FONT } from './brand.js';
import { seg, arrive, ease, fix } from './motion.js';
import { BEAT } from './timeline.mjs';

// the dump from AppStory, broken where a person would pause
// [text, x, the deadline in it, the beat its marker is drawn on]: the two dates are what Assist will pick out
const LINES = [
  ['presentation next friday', 150, 'next friday', 6],
  ['need slides', 640],
  ['and a practice run', 300],
  ['report due thursday', 820, 'thursday', 6.5],
  ['about half done', 200],
  ['renew passport, call mom', 560],
];
const TOP = 150, GAP = 136;

export function Intro() {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  // a little push on every hit, and a long lean in over the last two beats
  const hit = Math.max(...LINES.map((_, i) => {
    const d = t - i * BEAT;
    return d < 0 ? 0 : Math.exp(-d / 0.12);
  }));
  const lean = ease(seg(t, 6 * BEAT, 8 * BEAT));

  return (
    <AbsoluteFill className="tb-video" style={{ background: C.paper }}>
      <AbsoluteFill style={{ scale: fix(1 + 0.012 * hit + 0.08 * lean, 4), transformOrigin: '50% 45%' }}>
        {LINES.map(([, ], i) => (
          <div key={'r' + i} style={{
            position: 'absolute', left: 0, right: 0, top: TOP + i * GAP + 96, height: 2, background: C.border,
            transformOrigin: '0 50%', scale: `${fix(arrive(seg(t, i * 0.03, i * 0.03 + 0.5)), 4)} 1`,
          }} />
        ))}
        {LINES.map(([text, x, hl, beat], i) => {
          const at = i * BEAT;
          const k = arrive(seg(t, at, at + 0.22));
          const lit = hl ? arrive(seg(t, beat * BEAT, beat * BEAT + 0.2)) : 0;
          const cut = hl ? text.indexOf(hl) : -1;
          return (
            <div key={i} style={{
              position: 'absolute', left: x, top: TOP + i * GAP, whiteSpace: 'nowrap',
              fontFamily: FONT.ui, fontWeight: 500, fontSize: 84, lineHeight: '96px', letterSpacing: '-0.025em', color: C.ink,
              opacity: t >= at ? 1 : 0, scale: fix(1.18 - 0.18 * k, 4), transformOrigin: '0% 100%',
              translate: `0 ${fix(-18 * (1 - k))}px`,
            }}>
              {cut < 0 ? text : (
                <>
                  {text.slice(0, cut)}
                  <span style={{ position: 'relative', display: 'inline-block', padding: '0 .12em', margin: '0 -.12em' }}>
                    <span style={{
                      position: 'absolute', inset: '.1em 0 .04em', borderRadius: '.12em', background: C.lime,
                      transformOrigin: '0 50%', scale: `${fix(lit, 4)} 1`,
                    }} />
                    <span style={{ position: 'relative' }}>{hl}</span>
                  </span>
                  {text.slice(cut + hl.length)}
                </>
              )}
            </div>
          );
        })}
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
