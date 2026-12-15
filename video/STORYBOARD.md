# Taskbook ad: storyboard

46 seconds, 1920×1080, 30 fps, cut to a 120 BPM soundtrack (23 bars of 2 seconds). One person's real week, start to
finish, in the app's own UI.

Taskbook's design rules apply to the ad as well. Every frame of the app is the app's own CSS (`styles/`) on the
landing page's DOM kit (`src/landing/kit.js`), so the ad can't promise anything the app doesn't do. The type is the app's own
Bricolage Grotesque, Schibsted Grotesk and JetBrains Mono. Lime is a fill, never text on a light ground. The energy
comes from the edit, not from decoration:

- **Cut on the beat.** Every press, answer and landing block is on a beat. The cards are one bar long, and cuts
  back into the app land on the downbeat with a small zoom-in that settles.
- **The mark's bars are the wipes.** The logo's two ruled bars sweep across the frame to hide each cut into a card,
  and the slit between them shows the shot changing.
- **The cards alternate the mark's colours.** Lime and ink fill the whole frame, and the words slam in on eighth notes.
- **Presses punch.** The camera pushes in on each press and an olive ring marks where it landed. Blocks and rows
  land on eighth and sixteenth notes.
- **Still excluded:** gradients, glows, particles, light leaks, emoji and stock footage.

The content is the landing page's "Plan your week" demo (`landing/week.js`): its brain dump, its two questions, its
project and its `planSchedule` placements. The /breakdown shot is laid out as the landing's hero lays out its own
(`landing/hero.js`): the project's list with Assist open beside it.

| Bars | Time | Shot | What happens |
|------|------|------|--------------|
| 1–2 | 0–4 | Cold open | A ruled notebook page. The brain dump lands one phrase per beat: *presentation next friday / need slides / and a practice run / report due thursday / about half done / renew passport, call mom*. The deadlines get a lime marker, the page leans in, and the riser builds. |
| 3 | 4–6 | Card, lime | **Hand it *anything*.** The drop. |
| 4–5 | 6–10 | Assist | The dump pours into the composer, then Send on the downbeat throws the camera back. Thinking, then *Two quick questions, so this fits:* |
| 6 | 10–12 | Card, ink | **It *asks* before it guesses.** |
| 7–9 | 12–18 | Assist | *Half a day*, *Thursday afternoon* and Continue, a beat apart. The applied card's six lines land on sixteenths. |
| 10 | 18–20 | Card, lime | **Then it plans your *week*.** |
| 11–13 | 20–26 | Calendar | Auto time-block on the downbeat. Seven blocks drop in on eighth notes around four meetings, then the camera pulls back to the whole window. |
| 14 | 26–28 | Card, ink | **Every change has *Undo*.** |
| 15–16 | 28–32 | Assist | Undo on the downbeat. The card reads "undone" and the blocks lift out, last one first. |
| 17 | 32–34 | Card, lime | **Big tasks become *steps*.** |
| 18–20 | 34–40 | List | The Friday presentation project in the list view. `/bre` opens the / menu and Tab locks in the `/breakdown` chip. *Build the presentation slides into 4 steps* is typed, and Enter runs it. The camera whips to the list, where four steps open under the task one eighth note apart. Then it pulls back to the window, with *Added 4 steps* and its change card in Assist. All of it is done from the keyboard, so there's no pointer. |
| 21–23 | 40–46 | End band | The logo's bars run across an ink frame, the check draws in, then *Hand it anything. Get back tasks you can **start**.* and taskbook.me. The last chord hits and rings out. |

**Sound.** `scripts/music.mjs` synthesizes the cue from oscillators and seeded noise, so there's nothing to license.
It's a house groove in C (I–V–vi–IV), with a riser and a clap roll into every card and one long chord at the end.
A whoosh that travels left to right with each wipe goes on its own track (`sfx.wav`), along with a click on each
press. A licensed track can replace `public/music.wav` and keep the whooshes, as long as it's 120 BPM with its
downbeat at 0:00.
