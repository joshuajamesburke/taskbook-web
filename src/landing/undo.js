/* ---------------------------------------------------------------
   landing/undo.js — 08 Undo: asking in your own words, and staying
   in charge of what that changes, as aipanel.js and ai/chat.js do it.

   A plain request is answered by the model and its changes applied at
   once, shown as an action card ("Applied · 4 changes … Done — changed
   4.") with Undo; pressing it greys the list and says "Not applied."
   A deletion never applies itself: it waits on a Proposed card, ticked,
   with Cancel and Apply (chat.js needsApproval). The replies are the
   model's words, so they are plain sentences, without the lime
   highlight a / command's answer carries.
   --------------------------------------------------------------- */
import { el, fmtDate, addDays, today, parseYmd } from '../util.js';
import { scene, onResize, seg, ease, lerp, fix } from './engine.js';
import { assistPanel, userMsg, botMsg, actionCard, cursor, drawnField } from './kit.js';

const sec = document.getElementById('undo');
const stage = sec.querySelector('.lp-demo');

// the coming Friday, and the Monday after it
let fri = addDays(today(), 1);
while (parseYmd(fri).getDay() !== 5) fri = addDays(fri, 1);
const mon = addDays(fri, 3);
// four, so the question, the answer and the whole card fit the panel at once
const MOVED = ['Polish the empty states', 'Write onboarding copy', 'Improve the signup conversion rate', 'Set up analytics dashboard']
  .map((text) => ({ verb: 'Change', text, meta: `to ${fmtDate(mon)}` }));
const ASK1 = 'move everything due Friday to Monday';
const ASK2 = 'delete Think about pricing';
const DELETE = [{ verb: 'Delete', text: 'Think about pricing' }];

/* ------------------------------ build ------------------------------ */
const ai = assistPanel({ chips: ['Brief me on today', 'Time-block my day', 'What’s overdue?'] });
const field = drawnField(ai);
const empty = el('div', { class: 'ai-empty' }, el('div', {}, 'Ask about your tasks and schedule, or tell Assist what to change. Type ',
  el('span', { class: 'kbd' }, '/'), ' for the things it can do on its own.'));
const one = { sent: userMsg(ASK1), think: botMsg({ thinking: 'Thinking' }), reply: el('div') };
const two = { sent: userMsg(ASK2), think: botMsg({ thinking: 'Thinking' }), reply: el('div') };
ai.thread.append(empty, one.sent, one.think, one.reply, two.sent, two.think, two.reply);
const pointer = cursor();
ai.panel.append(pointer);
const frame = el('div', { class: 'lp-window lp-appframe lp-solo' }, ai.panel);
stage.append(frame);

let z = 1;
onResize(() => {
  const wide = innerWidth > 900;
  const h = wide ? innerHeight - 212 : 620;
  z = Math.max(0.7, Math.min(1.3, h / 640, (frame.parentNode.clientWidth - 2) / 440));
  ai.panel.style.zoom = z;
  frame.style.height = h + 'px';
  frame.style.width = 440 * z + 2 + 'px';
  ai.panel.style.height = h / z + 'px';
});

/** Where a button sits inside the panel, in the panel's own (unzoomed) pixels. */
function spot(btn) {
  const a = ai.panel.getBoundingClientRect(), r = btn.getBoundingClientRect();
  return { x: (r.left - a.left + r.width * 0.5) / z, y: (r.top - a.top + r.height * 0.6) / z };
}

let key = '';
scene(sec, (p) => {
  // 0.02–0.12 type · 0.13 send · 0.18 applied · 0.38 Undo pressed · 0.46–0.56 type · 0.57 send
  // · 0.62 proposed · 0.82 Apply pressed
  const s1 = p >= 0.13, a1 = p >= 0.18, undone = p >= 0.38, s2 = p >= 0.57, a2 = p >= 0.62, applied = p >= 0.82;
  let text = '';
  if (!s1) text = ASK1.slice(0, Math.round(ASK1.length * seg(p, 0.02, 0.12)));
  else if (p >= 0.46 && !s2) text = ASK2.slice(0, Math.round(ASK2.length * seg(p, 0.46, 0.56)));
  field.set(text);

  const k = [s1, a1, undone, s2, a2, applied].join();
  if (k !== key) {
    key = k;
    empty.hidden = s1;
    one.sent.hidden = !s1; one.think.hidden = !s1 || a1; one.reply.hidden = !a1;
    two.sent.hidden = !s2; two.think.hidden = !s2 || a2; two.reply.hidden = !a2;
    one.reply.replaceChildren(botMsg({ text: 'Moved 4 tasks from Friday to Monday.',
      card: actionCard({ status: undone ? 'cancelled' : 'applied', actions: MOVED, summary: 'changed 4' }) }));
    two.reply.replaceChildren(botMsg({ text: 'I’ll delete “Think about pricing” once you say so.',
      card: actionCard({ status: applied ? 'applied' : 'pending', actions: DELETE, summary: 'deleted 1' }) }));
    ai.thread.scrollTop = ai.thread.scrollHeight;                  // the newest answer in view, as the panel keeps it
  }

  // the pointer: to Undo on the first card, then to Apply on the second
  const undoBtn = one.reply.querySelector('.change-f .btn'), applyBtn = two.reply.querySelector('.btn.accent-fill');
  const go1 = ease(seg(p, 0.28, 0.36)), go2 = ease(seg(p, 0.72, 0.8));
  let at = null, show = 0;
  if (p >= 0.26 && p < 0.44 && undoBtn) { const t = spot(undoBtn); at = { x: lerp(t.x + 120, t.x, go1), y: lerp(t.y + 140, t.y, go1) }; show = seg(p, 0.26, 0.3) * (1 - seg(p, 0.4, 0.44)); }
  if (p >= 0.7 && p < 0.88 && (applyBtn || applied)) {
    const b = applyBtn || two.reply.querySelector('.change-f .btn');
    if (b) { const t = spot(b); at = { x: lerp(t.x + 100, t.x, go2), y: lerp(t.y + 120, t.y, go2) }; show = seg(p, 0.7, 0.74) * (1 - seg(p, 0.84, 0.88)); }
  }
  if (undoBtn) undoBtn.classList.toggle('lp-press', p >= 0.36 && p < 0.38);
  if (applyBtn) applyBtn.classList.toggle('lp-press', p >= 0.8 && p < 0.82);
  if (at) pointer.style.transform = `translate(${fix(at.x)}px, ${fix(at.y)}px)`;
  pointer.style.opacity = fix(show);
}, { dur: 6000 });
