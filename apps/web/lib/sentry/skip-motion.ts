/**
 * Tabs on a live tree report pointer moves several times a second. As traces
 * and breadcrumbs these requests would push out the ones that explain an error.
 */
import { MOTION_PATH } from '@/lib/live/protocol';

export const isMotion = (url: unknown): boolean => typeof url === 'string' && url.includes(MOTION_PATH);

/** Use as `tracesSampler` in place of `tracesSampleRate: rate`. */
export const sampleTraces = (rate: number) =>
  ({ attributes, inheritOrSampleWith }: {
    attributes?: Record<string, unknown>;
    inheritOrSampleWith: (fallback: number) => number;
  }): number =>
    isMotion(attributes?.['http.target']) || isMotion(attributes?.['url.full']) ? 0 : inheritOrSampleWith(rate);
