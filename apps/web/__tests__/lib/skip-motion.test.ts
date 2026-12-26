import { describe, expect, it } from 'vitest';
import { isMotion, sampleTraces } from '@/lib/sentry/skip-motion';

describe('keeping motion out of Sentry', () => {
  const rate = (attributes: Record<string, unknown> | undefined, parent?: number) =>
    sampleTraces(0.1)({ attributes, inheritOrSampleWith: (fallback) => parent ?? fallback });

  it('samples everything else as before', () => {
    expect(rate(undefined)).toBe(0.1);
    expect(rate({ 'http.target': '/api/live?client=a' })).toBe(0.1);
    expect(rate({ 'http.target': '/en/tree' }, 1)).toBe(1);
  });

  it('never traces motion, even as part of a sampled page', () => {
    expect(rate({ 'http.target': '/api/live/motion' }, 1)).toBe(0);
    expect([isMotion('https://x.test/api/live/motion'), isMotion('/api/live/presence'), isMotion(undefined)]).toEqual([true, false, false]);
  });
});
