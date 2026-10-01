/* ---------------------------------------------------------------
   main.js — bootstrap and the render loop.
   --------------------------------------------------------------- */
import { $, el, clamp } from './util.js';
import { state, load, save, emit, subscribe } from './store.js';
import { seed } from './seed.js';
import { renderSidebar } from './ui/sidebar.js';
import { renderMain } from './ui/views.js';
import { renderDetail } from './ui/detail.js';
import { renderAI } from './ui/aipanel.js';
import { installShortcuts } from './ui/shortcuts.js';
import { toast } from './ui/shell.js';
import { critique } from './ai/engine.js';
import { startSync, sync } from './sync.js';
import { startTodoist, todoist } from './todoist.js';
import { startGcal, gcal } from './gcal.js';

/* 'system' leaves the attribute off so the tokens' prefers-color-scheme block decides. */
export function applyTheme(theme) {
  if (theme === 'system' || !theme) delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

/* ------------------------------ boot ------------------------------ */
if (!load()) seed();
applyTheme(state.settings.theme);

const sidebar = $('#sidebar'), topbar = $('#topbar'), view = $('#view'), detail = $('#detail'), app = $('#app');

/* the drawer's tap-to-close backdrop, only present while it is open */
let scrim = null;
function paintScrim() {
  const want = !!state.ui.drawer && window.matchMedia('(max-width:900px)').matches;
  if (want && !scrim) {
    scrim = el('div', { class: 'drawer-scrim', onClick: () => { state.ui.drawer = false; emit(); } });
    document.body.append(scrim);
  } else if (!want && scrim) { scrim.remove(); scrim = null; }
}
window.addEventListener('resize', () => { if (!window.matchMedia('(max-width:900px)').matches && state.ui.drawer) { state.ui.drawer = false; } emit(); });

let scrollTop = 0;
function render() {
  scrollTop = view.scrollTop;
  app.classList.toggle('sb-collapsed', !!state.ui.sidebarCollapsed);
  app.classList.toggle('drawer', !!state.ui.drawer);
  app.classList.toggle('assist-open', !!state.ui.aiPanel);
  paintScrim();
  renderSidebar(sidebar);
  renderMain(topbar, view);
  renderDetail(detail);
  renderAI();
  view.scrollTop = scrollTop;
}
subscribe(render);
render();
installShortcuts();
startSync();   // after boot, so loading and seeding never count as edits to upload
startTodoist();
startGcal();

/* ------------------------ scroll shadow ------------------------ */
view.addEventListener('scroll', () => topbar.classList.toggle('scrolled', view.scrollTop > 4), { passive: true });

/* ------------------------ sidebar resize ------------------------ */
const resizer = $('#resizer');
let dragging = false;
resizer.addEventListener('mousedown', (e) => { dragging = true; resizer.classList.add('dragging'); e.preventDefault(); });
document.addEventListener('mousemove', (e) => {
  if (!dragging) return;
  const w = clamp(e.clientX, 180, 420);
  document.documentElement.style.setProperty('--sb-w', w + 'px');
});
document.addEventListener('mouseup', () => { dragging = false; resizer.classList.remove('dragging'); });

/* --------------- proactive review of high-severity flaws --------------- */
/* Runs once a session, a moment after load, and only speaks up when the
   structural pass finds something that will actually cause a miss.      */
setTimeout(async () => {
  if (!state.settings.autoCritique) return;
  if (sessionStorage.getItem('tb.autocritique')) return;
  sessionStorage.setItem('tb.autocritique', '1');
  try {
    const withDeadline = state.projects.filter((p) => p.deadline && p.deadline >= new Date().toISOString().slice(0, 10));
    for (const p of withDeadline) {
      const res = await critique({ project: p });
      const high = res.findings.filter((f) => f.severity === 'high');
      if (!high.length) continue;
      toast(`${p.name}: ${high.length} problem${high.length > 1 ? 's' : ''} that will cause a miss`, {
        actionLabel: 'Review',
        action: () => import('./ui/aipanel.js').then((m) => m.openAI('critique', { projectId: p.id })),
        ms: 11000,
      });
      break;
    }
  } catch (e) { console.warn('auto-review failed', e); }
}, 1600);

/* ------------------------ diagnostics ------------------------ */
window.taskbook = { state, save, emit, sync, todoist };
