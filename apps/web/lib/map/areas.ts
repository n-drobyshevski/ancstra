/** Areas on the map: a district, a parish or an estate that somebody outlined. */
import { z } from 'zod';
import { TREE_GROUP_COLORS, type TreeGroupColor } from '@ancstra/db/vocab';
import type { Position } from './geo';

/** [lng, lat], as in GeoJSON. */
export type Corner = [number, number];

export interface MapArea {
  id: string;
  name: string;
  color: TreeGroupColor;
  /** In drawing order; the first corner isn't repeated at the end. */
  corners: Corner[];
  /** The place text this area stands for, when it is a region rather than a point. */
  placeKey: string | null;
}

export const MIN_CORNERS = 3;
export const MAX_CORNERS = 500;
export const MAX_AREA_NAME = 120;

const round = (n: number) => Math.round(n * 1e5) / 1e5;

/** Twice the signed area in square degrees: zero when all corners lie on one line. */
function doubleArea(corners: readonly Corner[]): number {
  return corners.reduce((sum, [x, y], i) => {
    const [nx, ny] = corners[(i + 1) % corners.length]!;
    return sum + x * ny - nx * y;
  }, 0);
}

export const cornersSchema = z
  .array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]))
  .max(MAX_CORNERS)
  .transform((all) => {
    const corners = all.map(([x, y]): Corner => [round(x), round(y)]);
    // A repeated corner adds nothing, and GeoJSON rings end with the first one.
    return corners.filter(([x, y], i) => {
      const [nx, ny] = corners[(i + 1) % corners.length]!;
      return x !== nx || y !== ny;
    });
  })
  .refine((c) => c.length >= MIN_CORNERS && Math.abs(doubleArea(c)) > 1e-9, 'An area needs at least three corners that are not on one line');

export const areaSchema = z.object({
  name: z.string().trim().min(1).max(MAX_AREA_NAME),
  color: z.enum(TREE_GROUP_COLORS),
  corners: cornersSchema,
});

export function isInside(corners: readonly Corner[], { lat, lng }: Position): boolean {
  let inside = false;
  for (let i = 0, j = corners.length - 1; i < corners.length; j = i++) {
    const [xi, yi] = corners[i]!;
    const [xj, yj] = corners[j]!;
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The size decides which of two areas lies on top: the smaller one. */
export const areaSize = (corners: readonly Corner[]) => Math.abs(doubleArea(corners));

/** A spot inside the area for its name: the centroid, or the middle of the widest part beside it. */
export function areaCenter(corners: readonly Corner[]): Position {
  const double = doubleArea(corners);
  let [x, y] = [0, 0];
  corners.forEach(([ax, ay], i) => {
    const [bx, by] = corners[(i + 1) % corners.length]!;
    const cross = ax * by - bx * ay;
    x += (ax + bx) * cross;
    y += (ay + by) * cross;
  });
  const centroid = { lng: x / (3 * double), lat: y / (3 * double) };
  if (isInside(corners, centroid)) return { lat: round(centroid.lat), lng: round(centroid.lng) };

  // A curved area can leave its centroid outside. Between two corner heights there is always an inside.
  const ys = [...new Set(corners.map((c) => c[1]))].sort((a, b) => a - b);
  const clamped = Math.min(Math.max(centroid.lat, ys[0]!), ys[ys.length - 1]!);
  const above = ys.findIndex((v) => v > clamped);
  const hi = ys[above === -1 ? ys.length - 1 : above]!;
  const lo = ys[ys.indexOf(hi) - 1]!;
  const lat = (lo + hi) / 2;
  const crossings = corners
    .flatMap(([ax, ay], i) => {
      const [bx, by] = corners[(i + 1) % corners.length]!;
      return ay > lat !== by > lat ? [ax + ((bx - ax) * (lat - ay)) / (by - ay)] : [];
    })
    .sort((a, b) => a - b);
  let best = { width: -1, lng: crossings[0] ?? centroid.lng };
  for (let i = 0; i + 1 < crossings.length; i += 2) {
    const width = crossings[i + 1]! - crossings[i]!;
    if (width > best.width) best = { width, lng: (crossings[i]! + crossings[i + 1]!) / 2 };
  }
  return { lat: round(lat), lng: round(best.lng) };
}
