/* ---------------------------------------------------------------
   Ad.jsx — the whole ad, cut to the soundtrack's beat grid
   (timeline.mjs): the cold open, the app's story with a claim card
   at each turn, /breakdown in the project's list, and the closing band. Every cut into a card or the
   band is hidden behind the mark's bars (Wipe.jsx); every cut back
   into the app is a hard cut on the downbeat. STORYBOARD.md has the
   shot list; scripts/music.mjs writes public/music.wav and sfx.wav.
   --------------------------------------------------------------- */
import { Sequence, Series, staticFile } from 'remotion';
import { Audio } from '@remotion/media';
import { mouseClick } from '@remotion/sfx';
import { AppStory } from './AppStory.jsx';
import { TitleCard } from './TitleCard.jsx';
import { EndCard } from './EndCard.jsx';
import { Intro } from './Intro.jsx';
import { Wipe } from './Wipe.jsx';
import { Breakdown } from './Breakdown.jsx';
import { FPS, SHOTS, TOTAL_F, WIPES, WIPE_F, PRESSES, frameOf, breakdownPresses } from './timeline.mjs';

export { FPS };
export const DURATION = TOTAL_F;

const CARDS = [
  { n: '01', kicker: 'Assist', words: 'Hand it anything.', hl: 'anything', look: 'lime' },
  { n: '02', kicker: 'Questions', words: 'It asks before it guesses.', hl: 'asks', look: 'ink' },
  { n: '03', kicker: '/timeblock', words: 'Then it plans your week.', hl: 'week', look: 'lime' },
  { n: '04', kicker: 'Undo', words: 'Every change has Undo.', hl: 'Undo', look: 'ink' },
  { n: '05', kicker: '/breakdown', words: 'Big tasks become steps.', hl: 'steps', look: 'lime' },
];

const name = (s) => (s.kind === 'card' ? CARDS[s.card].words : s.kind === 'app' ? `App from ${s.from}s` : s.kind === 'end' ? 'End band' : s.kind === 'breakdown' ? '/breakdown in the list' : 'Cold open');

export function Ad() {
  return (
    <>
      <Series>
        {SHOTS.map((s) => (
          <Series.Sequence key={s.start} durationInFrames={s.frames} name={name(s)}>
            {s.kind === 'app' ? <AppStory from={s.from} />
              : s.kind === 'card' ? <TitleCard {...CARDS[s.card]} />
                : s.kind === 'breakdown' ? <Breakdown />
                  : s.kind === 'end' ? <EndCard /> : <Intro />}
          </Series.Sequence>
        ))}
      </Series>
      {WIPES.map((w) => (
        <Sequence key={w.frame} from={w.frame - WIPE_F} durationInFrames={2 * WIPE_F + 2} name="Wipe">
          <Wipe color={w.color} />
        </Sequence>
      ))}
      <Audio src={staticFile('music.wav')} volume={0.8} />
      <Audio src={staticFile('sfx.wav')} volume={0.5} />
      {[...PRESSES.map((t) => frameOf(t)).filter((f) => f != null), ...breakdownPresses()].map((f) => (
        <Sequence key={f} from={f - 1} durationInFrames={15} name="Click">
          <Audio src={mouseClick} volume={0.3} />
        </Sequence>
      ))}
    </>
  );
}
