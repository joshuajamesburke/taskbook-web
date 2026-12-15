/* ---------------------------------------------------------------
   TitleCard.jsx — one claim, set like the landing page sets it.

   Bricolage at its smallest optical size (the landing pins it too),
   ink on paper, flush left, with one word on the lime highlight the
   way the landing's headline marks "start". Words arrive one after
   another and the highlight is drawn in behind its word like a
   marker. The card holds still after that; the ad cuts away from it
   rather than fading it out.
   --------------------------------------------------------------- */
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { C, FONT } from './brand.js';
import { seg, arrive, fix } from './motion.js';

/**
 * @param {{kicker:string, n:string, words:string, hl:string}} props
 *   `hl` is the word (with any punctuation after it left outside the highlight) to mark.
 */
export function TitleCard({ kicker, n, words, hl }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const list = words.split(' ');
  const STAGGER = 0.09, IN = 0.42;
  const marked = list.findIndex((w) => w.replace(/[.,]$/, '') === hl);
  const markAt = marked * STAGGER + 0.22;

  return (
    <AbsoluteFill className="tb-video" style={{ background: C.paper, display: 'flex', flexDirection: 'column', justifyContent: 'center', paddingLeft: 168, paddingBottom: 70 }}>
      <div style={{ width: 1560 }}>
        <div style={{
          display: 'flex', alignItems: 'center', gap: 16, marginBottom: 44,
          fontFamily: FONT.mono, fontSize: 26, lineHeight: '34px', color: C.olive,
          opacity: fix(arrive(seg(t, 0, 0.3))),
        }}>
          <i style={{ width: 16, height: 16, borderRadius: 4, background: C.lime }} />
          <b style={{ fontWeight: 400, color: C.muted }}>{n}</b>
          <span>{kicker}</span>
        </div>
        <h1 style={{
          margin: 0, fontFamily: FONT.display, fontWeight: 800, fontSize: 150, lineHeight: 0.98,
          letterSpacing: '-0.041em', fontVariationSettings: '"opsz" 12', color: C.ink,
        }}>
          {list.map((w, i) => {
            const k = arrive(seg(t, i * STAGGER, i * STAGGER + IN));
            const isHl = i === marked;
            const core = isHl ? w.replace(/[.,]$/, '') : w;
            const tail = isHl ? w.slice(core.length) : '';
            return (
              <span key={i} style={{
                display: 'inline-block', marginRight: '0.22em', opacity: fix(k),
                translate: `0 ${fix(0.16 * (1 - k), 3)}em`,
              }}>
                {isHl ? (
                  <span style={{ position: 'relative', display: 'inline-block', padding: '0 .14em', margin: '0 -.04em' }}>
                    <span style={{
                      position: 'absolute', left: 0, right: 0, top: '.06em', bottom: '.02em', borderRadius: '.14em',
                      background: C.lime, transformOrigin: '0 50%',
                      scale: `${fix(arrive(seg(t, markAt, markAt + 0.38)), 4)} 1`,
                    }} />
                    <span style={{ position: 'relative' }}>{core}</span>
                  </span>
                ) : w}
                {tail}
              </span>
            );
          })}
        </h1>
      </div>
    </AbsoluteFill>
  );
}
