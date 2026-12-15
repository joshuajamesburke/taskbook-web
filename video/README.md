# Taskbook ad

A 34-second ad for Taskbook, made with [Remotion](https://www.remotion.dev). `STORYBOARD.md` has the shot list.

It is drawn with the app's own stylesheets, fonts and the landing page's DOM kit (`../src/landing/kit.js`), imported
from the repo, and its content is the landing's "Plan your week" demo (`../src/landing/week.js`). A change to either
shows up the next time it is rendered. If week.js's data changes, change `src/AppStory.jsx` to match.

This folder is the one place in the repo with npm dependencies. They're only used to render the video, and
`.assetsignore` keeps the folder out of the deploy.

```bash
cd video
npm i
npm run dev                                                   # Remotion Studio
npx remotion render src/index.ts TaskbookAd out/taskbook-ad.mp4
```

- `src/AppStory.jsx` is the app: the brain dump, Assist's questions, Auto time-block and Undo, with its own clock
  and camera.
- `src/TitleCard.jsx` is the four claims between the app shots.
- `src/EndCard.jsx` is the landing's closing band: the mark's bars, the check, and taskbook.me.
- `src/clock.js` pins today to Saturday 14 November 2026, so the dates read the same on every render.

Every frame is drawn from the frame number alone, and the app's CSS transitions and keyframes are turned off. That's
because Remotion captures frames out of order, in several tabs at once. There's no music bed: add a licensed track
before the ad runs anywhere.
