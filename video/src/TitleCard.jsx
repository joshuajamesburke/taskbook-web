/* ---------------------------------------------------------------
   TitleCard.jsx — one claim, a bar long, set like the landing sets
   its headlines: Bricolage at its smallest optical size, flush left,
   one word on a highlight.

   The cards alternate the mark's two colours as full-frame fills:
   lime (ink type, the highlight an ink block with lime letters) and
   ink (paper type, the highlight lime). Lime is never text on a light
   ground. Words slam in on eighth notes, the highlight is drawn in on
   the next one, and the whole card drifts slowly toward the viewer so
   the held frame never sits dead.
   --------------------------------------------------------------- */
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { C, FONT } from './brand.js';
import { seg, arrive, fix } from './motion.js';
import { BEAT } from './timeline.mjs';

const LOOK = {
  lime: { bg: C.lime, ink: C.ink, muted: 'rgba(23,23,27,.55)', chip: C.ink, hlBg: C.ink, hlInk: C.lime },
  ink: { bg: C.ink, ink: C.nightText, muted: C.nightMuted, chip: C.lime, hlBg: C.lime, hlInk: C.ink },
};

/**
 * @param {{kicker:string, n:string, words:string, hl:string, look:'lime'|'ink'}} props
 *   `hl` is the word to mark; punctuation after it stays outside the highlight.
 */
export function TitleCard({ kicker, n, words, hl, look = 'lime' }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const L = LOOK[look];
  const list = words.split(' ');
  const STEP = BEAT / 2;
  const marked = list.findIndex((w) => w.replace(/[.,]$/, '') === hl);
  const markAt = (marked + 1) * STEP;

  return (
    <AbsoluteFill className="tb-video" style={{ background: L.bg }}>
      <AbsoluteFill style={{
        display: 'flex', flexDirection: 'column', justifyContent: 'center', paddingLeft: 168, paddingBottom: 70,
        transformOrigin: '20% 50%', scale: fix(1 + 0.035 * seg(t, 0, 2), 4),
      }}>
        <div style={{ width: 1600 }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 16, marginBottom: 44,
            fontFamily: FONT.mono, fontSize: 26, lineHeight: '34px', color: L.ink,
            opacity: fix(arrive(seg(t, 0, 0.2))), translate: `${fix(-24 * (1 - arrive(seg(t, 0, 0.3))))}px 0`,
          }}>
            <i style={{ width: 16, height: 16, borderRadius: 4, background: L.chip }} />
            <b style={{ fontWeight: 400, color: L.muted }}>{n}</b>
            <span>{kicker}</span>
          </div>
          <h1 style={{
            margin: 0, fontFamily: FONT.display, fontWeight: 800, fontSize: 156, lineHeight: 0.98,
            letterSpacing: '-0.041em', fontVariationSettings: '"opsz" 12', color: L.ink,
          }}>
            {list.map((w, i) => {
              const at = i * STEP;
              const k = arrive(seg(t, at, at + 0.2));
              const isHl = i === marked;
              const core = isHl ? w.replace(/[.,]$/, '') : w;
              const tail = isHl ? w.slice(core.length) : '';
              const lit = arrive(seg(t, markAt, markAt + 0.22));
              return (
                <span key={i} style={{
                  display: 'inline-block', marginRight: '0.22em', opacity: t >= at ? 1 : 0,
                  scale: fix(1.22 - 0.22 * k, 4), translate: `0 ${fix(0.1 * (1 - k), 3)}em`, transformOrigin: '50% 80%',
                }}>
                  {isHl ? (
                    <span style={{ position: 'relative', display: 'inline-block', padding: '0 .14em', margin: '0 -.04em' }}>
                      <span style={{
                        position: 'absolute', left: 0, right: 0, top: '.06em', bottom: '.02em', borderRadius: '.14em',
                        background: L.hlBg, transformOrigin: '0 50%', scale: `${fix(lit, 4)} 1`,
                      }} />
                      <span style={{ position: 'relative', color: lit > 0.5 ? L.hlInk : L.ink }}>{core}</span>
                    </span>
                  ) : w}
                  {tail}
                </span>
              );
            })}
          </h1>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
