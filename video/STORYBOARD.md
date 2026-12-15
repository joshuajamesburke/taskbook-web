# Taskbook ad: storyboard

34 seconds, 1920×1080, 30 fps. One person's real week, start to finish, in the app's own UI.

Taskbook's design rules apply to the ad as well. Every frame of the app is the app's own CSS (`styles/`) on the
landing page's DOM kit (`src/landing/kit.js`), so the ad can't promise anything the app doesn't do. Type is the app's
own Bricolage Grotesque, Schibsted Grotesk and JetBrains Mono. Lime is a fill, never text. There are no gradients,
glows, particles, light leaks or emoji, and no stock footage. The cuts are hard, and the motion is critically
damped, as in `ui/motion.js`. The content is the landing page's "Plan your week" demo (`landing/week.js`): its brain
dump, its two questions, its project and its `planSchedule` placements.

| # | Time | Shot | What happens |
|---|------|------|--------------|
| 1 | 0.0–3.5 | Assist composer, 3× | The brain dump is typed the way it comes out: *presentation next friday, need slides and a practice run. report due thursday, about half done. renew passport, call mom* |
| 2 | 3.5–5.3 | Card | **Hand it *anything*.** |
| 3 | 5.3–8.5 | Assist panel | The camera pulls back from the composer. Send. Thinking. *Two quick questions, so this fits:* the question card arrives. |
| 4 | 8.5–10.3 | Card | **It *asks* before it guesses.** |
| 5 | 10.3–16.5 | Assist panel | The pointer picks *Half a day*, then *Thursday afternoon*, then Continue. The applied card lists the project and five tasks. |
| 6 | 16.5–18.3 | Card | **Then it plans your *week*.** |
| 7 | 18.3–24.5 | Calendar | Auto time-block. Seven blocks land around four meetings, each day's load bar fills, and the camera pulls back to the whole window. |
| 8 | 24.5–26.3 | Card | **Every change has *Undo*.** |
| 9 | 26.3–29.5 | Assist panel | The pointer presses Undo on the time-block card, the card reads "undone", and the blocks lift out of the week. |
| 10 | 29.5–34.0 | End band | The logo's two lime bars run across an ink frame, the check draws itself in, then *Hand it anything. Get back tasks you can **start**.* and taskbook.me. |

Sound: a quiet click on each press. There's no music bed, so add one licensed track under it before it runs anywhere.
