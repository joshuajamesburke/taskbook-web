/* ---------------------------------------------------------------
   landing/cta.js — the closing band: the mark's two bars run across
   the page and its check draws itself in as you reach the end.

   It is drawn to the mark's own grid (logo/, 24 units): bars 4 thick
   with 2 between, cut by a circle of radius 8 in the tile's colour, and
   the band is the tile. It isn't pinned, so its progress follows the
   scroll: from its top a quarter-screen up the window to just before
   the page ends, which every screen height reaches.
   --------------------------------------------------------------- */
import { scene, seg, fix } from './engine.js';

const sec = document.getElementById('start');
const check = sec.querySelector('.lp-cutout path');

scene(sec, (p) => {
  sec.style.setProperty('--bar', fix(0.1 + 0.9 * p, 4));
  const d = seg(p, 0.35, 1);
  check.style.strokeDashoffset = fix(1 - d, 4);
  check.style.opacity = d > 0 ? 1 : 0;                       // no round-cap dot before it starts
}, {
  at: (r, V) => {
    const left = document.documentElement.scrollHeight - (r.top + scrollY);   // band top to the page's end
    return (V - r.top - 250) / Math.max(200, left - 300);
  },
});
