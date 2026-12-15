/* ---------------------------------------------------------------
   motion.js — timing for the ad, in the app's own terms.

   ui/motion.js moves things with springs: critically damped for
   chrome, a touch of overshoot only for something dropped. These are
   the same curves as functions of progress (0–1), because a rendered
   frame has no "previous frame" for a live spring to integrate from.
   --------------------------------------------------------------- */
import { Easing } from 'remotion';

export const clamp01 = (x) => Math.min(1, Math.max(0, x));
/** Progress through [a, b]. */
export const seg = (t, a, b) => clamp01((t - a) / (b - a));
export const lerp = (a, b, k) => a + (b - a) * k;

/** --ease in app.css: what the app's hovers, presses and fades use. */
export const ease = Easing.bezier(0.2, 0, 0, 1);
/** For the camera: it starts as gently as it stops. */
export const inOut = Easing.bezier(0.65, 0, 0.35, 1);
/** Words and cards arriving: quick to start, long to settle. */
export const arrive = Easing.bezier(0.16, 1, 0.3, 1);

/** A critically damped spring's step response, normalised to land exactly on 1. */
const W = 7;
const END = 1 - (1 + W) * Math.exp(-W);
export const spring = (k) => (k <= 0 ? 0 : k >= 1 ? 1 : (1 - (1 + W * k) * Math.exp(-W * k)) / END);
/** SPRING.land: something put down overshoots its slot by a hair and settles. */
export const land = (k) => (k <= 0 ? 0 : k >= 1 ? 1 : 1 - Math.exp(-6 * k) * Math.cos(6.5 * k) * (1 - k));

/** A value per keyframe pair: keys are [t, value] with values of the same shape (numbers or objects of numbers). */
export function keyed(t, keys, curve = inOut) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1] = keys[i];
    if (t < t1) {
      const [t0, v0] = keys[i - 1];
      const k = curve(seg(t, t0, t1));
      if (typeof v0 === 'number') return lerp(v0, v1, k);
      return Object.fromEntries(Object.keys(v0).map((n) => [n, lerp(v0[n], v1[n], k)]));
    }
  }
  return keys[keys.length - 1][1];
}

/** Rounded for the style attribute, so two renders of a frame are byte-identical. */
export const fix = (n, d = 2) => Number(n.toFixed(d));
