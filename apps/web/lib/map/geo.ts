export interface Position {
  lat: number;
  lng: number;
}

const RAD = Math.PI / 180;

/** As the crow flies. */
export function distanceKm(a: Position, b: Position): number {
  const h =
    Math.sin(((b.lat - a.lat) * RAD) / 2) ** 2 +
    Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(((b.lng - a.lng) * RAD) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

const STEPS = 32;
/** How far a line bows out, as a share of its length. */
const BOW = 0.16;

// The map's own projection, so the curve looks even on it.
const toY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2)) / RAD;
const toLat = (y: number) => (2 * Math.atan(Math.exp(y * RAD)) - Math.PI / 2) / RAD;

/**
 * A line that always bows to the same side of the way ahead, so going there and
 * coming back are two lines, not one drawn twice.
 */
export function curve(from: readonly [number, number], to: readonly [number, number]): [number, number][] {
  const [x1, y1] = [from[0], toY(from[1])];
  const [x2, y2] = [to[0], toY(to[1])];
  const cx = (x1 + x2) / 2 - (y2 - y1) * BOW * 2;
  const cy = (y1 + y2) / 2 + (x2 - x1) * BOW * 2;
  return Array.from({ length: STEPS + 1 }, (_, i) => {
    const t = i / STEPS;
    const [a, b, c] = [(1 - t) ** 2, 2 * t * (1 - t), t ** 2];
    return [a * x1 + b * cx + c * x2, toLat(a * y1 + b * cy + c * y2)];
  });
}

/** This share of the events has to be in the first view, when the rest is far away. */
const MAIN_SHARE = 0.85;
/** How many times wider the whole must be than the main part to be left out at first. */
const FAR_APART = 3;

const middle = (values: readonly { at: number; weight: number }[]): number => {
  const sorted = values.toSorted((a, b) => a.at - b.at);
  let left = sorted.reduce((sum, v) => sum + v.weight, 0) / 2;
  return sorted.find((v) => (left -= v.weight) <= 0)?.at ?? 0;
};
const width = (points: readonly Position[]) => {
  const [lats, lngs] = [points.map((p) => p.lat), points.map((p) => p.lng)];
  return Math.max(Math.max(...lats) - Math.min(...lats), Math.max(...lngs) - Math.min(...lngs));
};

/**
 * The points for the first view. One emigrant overseas would shrink everyone
 * else to a single spot, so points far from where most events are stay out.
 */
export function mainPart<T extends Position>(points: readonly T[], weight: (point: T) => number): readonly T[] {
  const center = {
    lat: middle(points.map((p) => ({ at: p.lat, weight: weight(p) }))),
    lng: middle(points.map((p) => ({ at: p.lng, weight: weight(p) }))),
  };
  const near = points.toSorted((a, b) => distanceKm(center, a) - distanceKm(center, b));
  const enough = MAIN_SHARE * points.reduce((sum, p) => sum + weight(p), 0);
  let sum = 0;
  const main = near.slice(0, near.findIndex((p) => (sum += weight(p)) >= enough) + 1);
  // With a single place in the main part there is no width to compare with.
  return main.length > 1 && width(points) > FAR_APART * width(main) ? main : points;
}
