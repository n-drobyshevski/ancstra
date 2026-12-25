/**
 * Fan arrangement of the tree canvas: the rows of the family layout bent
 * into half-rings around a hub above the tree. The eldest generation sits
 * on the inner ring, each later one on a wider ring below it, and every
 * card keeps its place in the row order, so a child stays under the same
 * angle as its parents.
 */
import type { Node } from '@xyflow/react';

/** Centre of the rings, in flow coordinates. */
export interface FanHub {
  cx: number;
  cy: number;
}

interface Point {
  x: number;
  y: number;
}

/** Half a turn: the fan opens downward from the hub, left to right. */
const SPAN = Math.PI;

/** Point at radius `r` and angle `a` (0 = straight down from the hub). */
export function fanPoint(hub: FanHub, r: number, a: number): Point {
  return { x: hub.cx + r * Math.sin(a), y: hub.cy + r * Math.cos(a) };
}

/** Radius and angle of a point, the inverse of {@link fanPoint}. */
export function fanPolar(hub: FanHub, p: Point): { r: number; a: number } {
  const dx = p.x - hub.cx;
  const dy = p.y - hub.cy;
  return { r: Math.hypot(dx, dy), a: Math.atan2(dx, dy) };
}

/**
 * Bends a row layout into the fan. `card` is the size of a person card in
 * the current style. Nodes other than person cards keep their position.
 */
export function bendIntoFan(
  nodes: Node[],
  card: { width: number; height: number },
): { nodes: Node[]; hub: FanHub } {
  const people = nodes.filter((n) => n.type === 'person');
  if (people.length === 0) return { nodes, hub: { cx: 0, cy: 0 } };
  const centre = (n: Node): Point => ({
    x: n.position.x + card.width / 2,
    y: n.position.y + card.height / 2,
  });

  const xs = people.map((n) => centre(n).x);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const width = maxX - minX;

  // Generations are the distinct row heights of the layout.
  const rows = [...new Set(people.map((n) => Math.round(centre(n).y)))].sort((a, b) => a - b);
  const rowIndex = new Map(rows.map((y, i) => [y, i]));
  let rowStep = Infinity;
  for (let i = 1; i < rows.length; i += 1) rowStep = Math.min(rowStep, rows[i]! - rows[i - 1]!);
  if (!Number.isFinite(rowStep)) rowStep = card.height * 2.5;
  // At the two ends of the fan the rings run vertically and neighbouring
  // generations sit side by side, so the rings are at least a card's width
  // apart there.
  const ringStep = Math.max(rowStep, card.width + 60);
  // A card's neighbours along its ring must stay at least as far apart as
  // the closest neighbours anywhere in the rows. Rings grow outward, so
  // only the densest rows (usually the youngest) need the full radius; the
  // inner ring is as small as that allows.
  const rowXs = new Map<number, number[]>();
  for (const n of people) {
    const c = centre(n);
    const r = rowIndex.get(Math.round(c.y)) ?? 0;
    const list = rowXs.get(r);
    if (list) list.push(c.x);
    else rowXs.set(r, [c.x]);
  }
  const closest = new Map<number, number>();
  for (const [r, list] of rowXs) {
    list.sort((a, b) => a - b);
    let d = Infinity;
    for (let i = 1; i < list.length; i += 1) d = Math.min(d, list[i]! - list[i - 1]!);
    if (Number.isFinite(d) && d > 0) closest.set(r, d);
  }
  const stride = Math.max(card.width, Math.min(...closest.values()));
  let inner = Math.max(ringStep, card.width * 1.5);
  for (const [r, d] of closest) {
    const needed = (width * stride) / (SPAN * d);
    inner = Math.max(inner, needed - r * ringStep);
  }

  const hub: FanHub = { cx: (minX + maxX) / 2, cy: rows[0]! - inner };
  const moved = new Map<string, Point>();
  for (const n of people) {
    const c = centre(n);
    const r = inner + (rowIndex.get(Math.round(c.y)) ?? 0) * ringStep;
    const a = width > 0 ? -SPAN / 2 + (SPAN * (c.x - minX)) / width : 0;
    const p = fanPoint(hub, r, a);
    moved.set(n.id, { x: p.x - card.width / 2, y: p.y - card.height / 2 });
  }
  return {
    nodes: nodes.map((n) => {
      const p = moved.get(n.id);
      return p ? { ...n, position: p } : n;
    }),
    hub,
  };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Half the size of a box measured along the ray at angle `a`. */
export function fanReach(a: number, box: { width: number; height: number }): number {
  return Math.min(
    box.width / 2 / Math.max(Math.abs(Math.sin(a)), 1e-6),
    box.height / 2 / Math.max(Math.abs(Math.cos(a)), 1e-6),
  );
}

/**
 * Line from the parents (`from`, the middle of a couple or the one parent)
 * to a child, for the fan: out along the parents' angle to the ring halfway
 * to the child, along that ring to the child's angle, then out to the
 * child. A child dragged inside its parents' ring gets a straight line.
 * `ring` replaces the ring halfway.
 */
export function getFanEdgePath(hub: FanHub, from: Point, to: Point, straight = false, ring?: number): string {
  const p = fanPolar(hub, from);
  const c = fanPolar(hub, to);
  if (straight || c.r <= p.r + 1) {
    return `M ${r2(from.x)},${r2(from.y)} L ${r2(to.x)},${r2(to.y)}`;
  }
  const mid = ring ?? (p.r + c.r) / 2;
  const a = fanPoint(hub, mid, p.a);
  const b = fanPoint(hub, mid, c.a);
  // Increasing angle runs left → bottom → right, which is counter-clockwise
  // on screen (sweep 0).
  const sweep = c.a < p.a ? 1 : 0;
  const large = Math.abs(c.a - p.a) > Math.PI ? 1 : 0;
  return [
    `M ${r2(from.x)},${r2(from.y)}`,
    `L ${r2(a.x)},${r2(a.y)}`,
    `A ${r2(mid)},${r2(mid)} 0 ${large} ${sweep} ${r2(b.x)},${r2(b.y)}`,
    `L ${r2(to.x)},${r2(to.y)}`,
  ].join(' ');
}
