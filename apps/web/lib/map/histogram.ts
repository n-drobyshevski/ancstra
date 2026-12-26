import type { MapEvent } from './map-data';
import { eventYear } from './pins';

export interface Histogram {
  /** Years in one bar. */
  size: number;
  /** First year of the first bar. */
  start: number;
  /** The year after the last bar. */
  end: number;
  counts: number[];
}

const SIZES = [1, 2, 5, 10, 20, 25, 50, 100];
const MAX_BARS = 30;

/** Events by year, in the smallest round step that keeps the bars readable. */
export function histogram(events: readonly MapEvent[], bounds: { min: number; max: number }): Histogram {
  const bars = (size: number) => Math.floor(bounds.max / size) - Math.floor(bounds.min / size) + 1;
  const size = SIZES.find((s) => bars(s) <= MAX_BARS) ?? SIZES[SIZES.length - 1]!;
  const start = Math.floor(bounds.min / size) * size;
  const counts = Array.from({ length: bars(size) }, () => 0);
  for (const e of events) {
    const year = eventYear(e);
    if (year !== null && year >= bounds.min && year <= bounds.max) counts[Math.floor((year - start) / size)]!++;
  }
  return { size, start, end: start + counts.length * size, counts };
}
