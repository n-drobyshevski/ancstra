import { describe, it, expect } from 'vitest';
import { areaCenter, areaSchema, isInside, type Corner } from '@/lib/map/areas';
import { curve, distanceKm, mainPart } from '@/lib/map/geo';
import { histogram } from '@/lib/map/histogram';
import type { MapEvent } from '@/lib/map/map-data';

const square: Corner[] = [[20, 50], [30, 50], [30, 60], [20, 60]];
/** Open to the right: its centroid lies in the opening. */
const horseshoe: Corner[] = [[0, 0], [10, 0], [10, 1], [1, 1], [1, 9], [10, 9], [10, 10], [0, 10]];

describe('areas', () => {
  it('tells inside from outside, also for a shape with a bay', () => {
    expect(isInside(square, { lat: 55, lng: 25 })).toBe(true);
    expect(isInside(square, { lat: 55, lng: 31 })).toBe(false);
    expect(isInside(horseshoe, { lat: 5, lng: 5 })).toBe(false);
    expect(isInside(horseshoe, { lat: 0.5, lng: 5 })).toBe(true);
  });

  it('puts the name inside the area, whichever way it was drawn', () => {
    expect(areaCenter(square)).toEqual({ lat: 55, lng: 25 });
    expect(areaCenter([...square].reverse())).toEqual({ lat: 55, lng: 25 });
    expect(isInside(horseshoe, areaCenter(horseshoe))).toBe(true);
  });

  it('drops repeated corners and refuses a shape without a surface', () => {
    const parse = (corners: number[][]) => areaSchema.safeParse({ name: 'x', color: 'moss', corners });
    expect(parse([...square, square[0]!]).data?.corners).toEqual(square);
    expect(parse([[20, 50], [30, 50]]).success).toBe(false);
    expect(parse([[20, 50], [25, 50], [30, 50]]).success).toBe(false);
    expect(parse([[20, 50], [20, 50], [30, 50], [30, 50]]).success).toBe(false);
    expect(parse([[20, 50], [190, 50], [30, 60]]).success).toBe(false);
  });
});

describe('path geometry', () => {
  it('measures as the crow flies', () => {
    expect(distanceKm({ lat: 53.9, lng: 27.56 }, { lat: 56.95, lng: 24.1 })).toBeCloseTo(404, -1);
  });
  it('bows the way there and the way back to different sides', () => {
    const there = curve([10, 50], [20, 50]);
    const back = curve([20, 50], [10, 50]);
    expect(there[0]![0]).toBeCloseTo(10);
    expect(there.at(-1)![1]).toBeCloseTo(50);
    expect(Math.sign(there[16]![1] - 50)).toBe(-Math.sign(back[16]![1] - 50));
  });
});

describe('the first view', () => {
  const minsk = { lat: 53.9, lng: 27.56, events: 20 };
  const vitebsk = { lat: 55.19, lng: 30.2, events: 10 };
  const vilna = { lat: 54.69, lng: 25.28, events: 9 };
  const newYork = { lat: 40.71, lng: -74, events: 2 };
  const main = (points: { lat: number; lng: number; events: number }[]) => new Set(mainPart(points, (p) => p.events));

  it('leaves out a few events far from the rest', () => {
    expect(main([minsk, newYork, vitebsk, vilna])).toEqual(new Set([minsk, vitebsk, vilna]));
  });
  it('keeps everything when the far place matters, or nothing is far', () => {
    const many = { ...newYork, events: 30 };
    expect(main([minsk, many, vitebsk, vilna])).toEqual(new Set([minsk, many, vitebsk, vilna]));
    expect(main([minsk, vitebsk, vilna])).toEqual(new Set([minsk, vitebsk, vilna]));
  });
  it('keeps two lone places', () => {
    expect(main([minsk, newYork])).toEqual(new Set([minsk, newYork]));
    expect(main([minsk])).toEqual(new Set([minsk]));
  });
});

describe('bars of the time strip', () => {
  const event = (year: number | null) =>
    ({ id: String(year), type: 'birth', date: null, dateSort: year && year * 10000, placeKey: 'x', personIds: [] }) as unknown as MapEvent;

  it('uses round steps and counts each dated event once', () => {
    const bars = histogram([event(1826), event(1829), event(1830), event(2004), event(null)], { min: 1826, max: 2004 });
    expect(bars).toMatchObject({ size: 10, start: 1820, end: 2010 });
    expect(bars.counts).toHaveLength(19);
    expect([bars.counts[0], bars.counts[1], bars.counts[18]]).toEqual([2, 1, 1]);
  });
  it('shows single years for a short span', () => {
    expect(histogram([event(1900)], { min: 1900, max: 1900 })).toEqual({ size: 1, start: 1900, end: 1901, counts: [1] });
  });
});
