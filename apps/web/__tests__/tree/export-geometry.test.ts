import { describe, expect, it } from 'vitest';
import {
  computeExportFrame,
  computePdfPage,
  DESKTOP_RASTER_LIMITS,
  EXPORT_PADDING,
  SVG_LIMITS,
  TOUCH_RASTER_LIMITS,
  type Rect,
} from '@/lib/tree/export-geometry';

const trees: Record<string, Rect> = {
  'one card': { x: 0, y: 0, width: 240, height: 70 },
  'a wide tree left of the origin': { x: -9_000, y: 120, width: 22_880, height: 1_210 },
  'a huge fan': { x: -40_000, y: -38_000, width: 80_000, height: 76_000 },
};

describe('computeExportFrame', () => {
  for (const [name, bounds] of Object.entries(trees)) {
    for (const limits of [DESKTOP_RASTER_LIMITS, TOUCH_RASTER_LIMITS, SVG_LIMITS]) {
      it(`fits ${name} whole within ${limits.maxSide}px`, () => {
        const f = computeExportFrame(bounds, limits);
        expect(Math.max(f.width, f.height)).toBeLessThanOrEqual(limits.maxSide);
        expect(f.width * f.height).toBeLessThanOrEqual(limits.maxArea);
        // Every corner of the tree lands inside the image.
        expect(bounds.x * f.scale + f.translateX).toBeGreaterThanOrEqual(0);
        expect(bounds.y * f.scale + f.translateY).toBeGreaterThanOrEqual(0);
        expect((bounds.x + bounds.width) * f.scale + f.translateX).toBeLessThanOrEqual(f.width);
        expect((bounds.y + bounds.height) * f.scale + f.translateY).toBeLessThanOrEqual(f.height);
      });
    }
  }

  it('draws a small tree at double size, in the shape of the tree', () => {
    const f = computeExportFrame(trees['one card']!, DESKTOP_RASTER_LIMITS);
    expect(f.scale).toBe(2);
    expect(f.width).toBe((240 + 2 * EXPORT_PADDING) * 2);
    expect(f.height).toBe((70 + 2 * EXPORT_PADDING) * 2);
  });
});

describe('computePdfPage', () => {
  it('keeps the proportions and the 14,400 pt side limit', () => {
    const f = computeExportFrame(trees['a wide tree left of the origin']!, DESKTOP_RASTER_LIMITS);
    const page = computePdfPage(f);
    expect(page.width).toBeCloseTo(14_400);
    expect(page.width / page.height).toBeCloseTo(f.width / f.height);
  });
});
