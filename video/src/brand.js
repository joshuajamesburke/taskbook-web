/* ---------------------------------------------------------------
   brand.js — the app's own look, loaded into the video.

   The ad is drawn with Taskbook's real stylesheets and fonts, imported
   straight from the repo rather than copied, so a change to the app's
   CSS shows up here the next time the video is rendered. video.css
   only turns off the app's time-based motion: every frame of a render
   is captured on its own, so anything that moves has to be driven by
   the frame number instead.
   --------------------------------------------------------------- */
import { loadFont } from '@remotion/fonts';
import '../../styles/tokens.css';
import '../../styles/app.css';
import '../../styles/landing.css';
import './video.css';
import bricolage from '../../fonts/bricolage-latin.woff2';
import schibsted from '../../fonts/schibsted-latin.woff2';
import jetbrains from '../../fonts/jetbrains-latin.woff2';

export const fontsReady = Promise.all([
  loadFont({ family: 'Bricolage Grotesque', url: bricolage, weight: '700 800' }),
  loadFont({ family: 'Schibsted Grotesk', url: schibsted, weight: '400 600' }),
  loadFont({ family: 'JetBrains Mono', url: jetbrains, weight: '400 500' }),
]);

/* tokens.css, light: the only colours the video uses */
export const C = {
  paper: '#F4F3EF',
  ink: '#17171B',
  lime: '#CDEB5A',
  olive: '#3F5A0A',
  muted: '#64646C',
  border: '#D6D5CC',
  nightText: '#ECE7DD',
  nightMuted: '#A29C90',
};
export const FONT = {
  display: "'Bricolage Grotesque', system-ui, sans-serif",
  ui: "'Schibsted Grotesk', system-ui, sans-serif",
  mono: "'JetBrains Mono', ui-monospace, monospace",
};
