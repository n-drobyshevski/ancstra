/**
 * Other people's pointers, cards and views arrive about twelve times a second.
 * Drawing them every frame, each time a part of the way closer, looks
 * continuous at the price of trailing by about this long.
 */
const TRAIL_MS = 70;

/**
 * The part of the remaining way to go after `ms`; the same speed at any frame
 * rate. The first frame's timestamp can lie just before the moment that asked
 * for it, and that must not lead backwards.
 */
export const approach = (ms: number): number => 1 - Math.exp(-Math.max(0, ms) / TRAIL_MS);

/** `from` moved towards `to`; exactly there once it is within half a unit. */
export function towards(from: number, to: number, share: number): number {
  const next = from + (to - from) * share;
  return Math.abs(to - next) < 0.5 ? to : next;
}

export const prefersStill = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
