/* ---------------------------------------------------------------
   Ad.jsx — the whole ad: the app's story, cut with four claims and
   the closing band. Hard cuts throughout, so each claim lands on its
   own frame. STORYBOARD.md has the shot list.
   --------------------------------------------------------------- */
import { Sequence, Series, useVideoConfig } from 'remotion';
import { Audio } from '@remotion/media';
import { mouseClick } from '@remotion/sfx';
import { AppStory, PARTS, PRESSES } from './AppStory.jsx';
import { TitleCard } from './TitleCard.jsx';
import { EndCard } from './EndCard.jsx';

export const FPS = 30;
const CARD = 54;                  // 1.8s: long enough to read twice
const END = 135;

const CARDS = [
  { n: '01', kicker: 'Assist', words: 'Hand it anything.', hl: 'anything' },
  { n: '02', kicker: 'Questions', words: 'It asks before it guesses.', hl: 'asks' },
  { n: '03', kicker: '/timeblock', words: 'Then it plans your week.', hl: 'week' },
  { n: '04', kicker: 'Undo', words: 'Every change has Undo.', hl: 'Undo' },
];

/** Each shot with its length in frames, in order: a stretch of the app, then a card, ending on the band. */
const shots = [];
PARTS.forEach(([a, b], i) => {
  shots.push({ kind: 'app', from: a, frames: Math.round((b - a) * FPS) });
  if (CARDS[i]) shots.push({ kind: 'card', card: CARDS[i], frames: CARD });
});
shots.push({ kind: 'end', frames: END });
export const DURATION = shots.reduce((n, s) => n + s.frames, 0);

/** The frame a moment of the app's story falls on, once the cards are cut in. */
function frameOf(storyT) {
  let at = 0;
  for (const s of shots) {
    if (s.kind === 'app' && storyT >= s.from && storyT < s.from + s.frames / FPS) return at + Math.round((storyT - s.from) * FPS);
    at += s.frames;
  }
  return null;
}

export function Ad() {
  const { fps } = useVideoConfig();
  return (
    <>
      <Series>
        {shots.map((s, i) => (
          <Series.Sequence key={i} durationInFrames={s.frames} name={s.kind === 'card' ? s.card.words : s.kind === 'app' ? `App ${s.from}s` : 'End band'}>
            {s.kind === 'app' ? <AppStory from={s.from} /> : s.kind === 'card' ? <TitleCard {...s.card} /> : <EndCard />}
          </Series.Sequence>
        ))}
      </Series>
      {PRESSES.map((t) => frameOf(t)).filter((f) => f != null).map((f) => (
        <Sequence key={f} from={f - Math.round(0.03 * fps)} durationInFrames={Math.round(0.5 * fps)} name="Click">
          <Audio src={mouseClick} volume={0.35} />
        </Sequence>
      ))}
    </>
  );
}
