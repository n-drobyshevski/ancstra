import { describe, expect, it } from 'vitest';
import { approach, towards } from '@/lib/live/smooth';

describe('smoothing', () => {
  it('covers the same distance at any frame rate', () => {
    const after = (frames: number, ms: number) => {
      let left = 1;
      for (let i = 0; i < frames; i += 1) left *= 1 - approach(ms);
      return left;
    };
    expect(after(10, 16)).toBeCloseTo(after(5, 32), 10);
  });

  it('never goes backwards, even when a frame is stamped before it was asked for', () => {
    expect(approach(-4)).toBe(0);
    expect(towards(0, 100, approach(-4))).toBe(0);
  });

  it('arrives exactly', () => {
    let at = 0;
    for (let i = 0; i < 100; i += 1) at = towards(at, 33.3, approach(16));
    expect(at).toBe(33.3);
  });
});
