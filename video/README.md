# Taskbook ad

A 46-second ad for Taskbook, made with [Remotion](https://www.remotion.dev). `STORYBOARD.md` has the shot list.

It is drawn with the app's own stylesheets, fonts and the landing page's DOM kit (`../src/landing/kit.js`), imported
from the repo, and its content is the landing's "Plan your week" demo (`../src/landing/week.js`). A change to either
shows up the next time it is rendered. If week.js's data changes, change `src/AppStory.jsx` to match.

This folder is the one place in the repo with npm dependencies. They're only used to render the video, and
`.assetsignore` keeps the folder out of the deploy.

```bash
cd video
npm i
npm run dev       # writes the soundtrack, then opens Remotion Studio
npm run render    # writes the soundtrack, then renders out/taskbook-ad.mp4
```

- `src/timeline.mjs` is the beat grid (120 BPM, a bar is 60 frames): the shots, the wipes and the moment of every
  press. Both the picture and the music read it, so moving a shot means changing it here.
- `scripts/music.mjs` synthesizes `public/music.wav` (the cue) and `public/sfx.wav` (the wipes' whooshes). Both are
  generated, so they aren't committed.
- `src/Intro.jsx` is the cold open: the brain dump written onto a ruled page, one phrase per beat.
- `src/Wipe.jsx` is the cut into each card: the logo's two bars sweeping across the frame.
- `src/AppStory.jsx` is the app: the brain dump, Assist's questions, Auto time-block and Undo, with its own clock
  and camera.
- `src/Breakdown.jsx` is `/breakdown` in the project's list view, after Undo: four steps open under the slides task.
- `src/TitleCard.jsx` is the five claims between the app shots, alternating lime and ink.
- `src/EndCard.jsx` is the landing's closing band: the mark's bars, the check, and taskbook.me.
- `src/clock.js` pins today to Saturday 14 November 2026, so the dates read the same on every render.

Every frame is drawn from the frame number alone, and the app's CSS transitions and keyframes are turned off. That's
because Remotion captures frames out of order, in several tabs at once. The music is synthesized. To use a licensed
track instead, replace `public/music.wav` with one at 120 BPM whose downbeat is at 0:00.
