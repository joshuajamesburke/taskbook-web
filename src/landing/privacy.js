/* ---------------------------------------------------------------
   landing/privacy.js — the privacy page counts as a visit, and holds
   the switch that stops this browser being counted as a visitor.
   --------------------------------------------------------------- */
import { visitCount, visitsCounted, setVisitsCounted, askedNotToTrack } from '../visit.js';

visitCount('privacy_view');

const button = document.getElementById('nocount');
const note = document.getElementById('nocount-note');
function draw() {
  if (askedNotToTrack()) {
    button.hidden = true;
    note.textContent = 'Your browser asks sites not to track it, so it isn’t counted.';
    return;
  }
  const on = visitsCounted();
  button.textContent = on ? 'Stop counting this browser' : 'Count this browser again';
  note.textContent = on ? '' : 'This browser isn’t counted as a visitor.';
}
button?.addEventListener('click', () => { setVisitsCounted(!visitsCounted()); draw(); });
if (button) draw();
