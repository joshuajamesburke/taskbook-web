/* ---------------------------------------------------------------
   landing/track.js — what the landing page counts (through visit.js):
   the view, how far down the page each visitor gets, fifteen seconds
   spent on it, the hero demo watched to the end, and which button they
   pressed. A visitor's way down the page is the part of the funnel the
   app can't see.
   --------------------------------------------------------------- */
import { visitCount, sendVisits } from '../visit.js';

visitCount('lp_view');

// a section counts as reached once its top has come most of the way up the screen
const sections = [...document.querySelectorAll('main > section[id]')].filter((s) => s.id !== 'top');
const reached = new Set();
const reach = (node) => {
  if (reached.has(node.id)) return;
  reached.add(node.id);
  io.unobserve(node);
  visitCount(`lp_sec_${node.id.replace(/-/g, '_')}`);
};
const io = new IntersectionObserver((entries) => { for (const e of entries) if (e.isIntersecting) reach(e.target); }, { rootMargin: '0px 0px -40% 0px' });
sections.forEach((s) => io.observe(s));
// the last sections can't scroll that far up: at the foot of the page, whatever is on screen has been reached
addEventListener('scroll', () => {
  if (scrollY + innerHeight < document.documentElement.scrollHeight - 2) return;
  for (const s of sections) if (s.getBoundingClientRect().top < innerHeight) reach(s);
}, { passive: true });

// fifteen seconds with the page in front of them, not fifteen seconds in a background tab
let shown = 0;
const engaged = setInterval(() => {
  if (document.hidden) return;
  if (++shown >= 15) { clearInterval(engaged); visitCount('lp_engaged'); }
}, 1000);

document.querySelector('.lp-hero')?.addEventListener('lp-hero-done', () => visitCount('lp_hero_done'), { once: true });

document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href]');
  const href = a?.getAttribute('href') || '';
  if (href === '#see') { visitCount('lp_watch'); return; }
  if (!href.startsWith('/app?signin') && !href.startsWith('/app?try')) return;
  visitCount(a.closest('.lp-top') ? (a.classList.contains('lp-signin') ? 'lp_signin_top' : 'lp_cta_top') : a.closest('.lp-hero') ? 'lp_cta_hero' : 'lp_cta_end');
  sendVisits(true);       // the page is about to go
}, true);
