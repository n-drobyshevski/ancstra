import type { Edge, Node } from '@xyflow/react';

export type Point = { x: number; y: number };

export interface PlacementDims {
  width: number;
  height: number;
  /** Smallest horizontal gap between two cards in a row. */
  gap: number;
}

type Relation = 'partner' | 'parent' | 'child' | 'sibling';
// Which relative a new person is placed against, best first: a partner
// fixes both row and side, a parent fixes the row above, a child the row
// below. Siblings count only when their parents are unknown.
const PREFERENCE: Relation[] = ['partner', 'parent', 'child', 'sibling'];

/** For each person, their relatives in the tree and how they relate. */
function relativesOf(edges: Edge[]): Map<string, Array<{ id: string; as: Relation }>> {
  const out = new Map<string, Array<{ id: string; as: Relation }>>();
  const add = (a: string, b: string, as: Relation) => {
    const list = out.get(a) ?? [];
    list.push({ id: b, as });
    out.set(a, list);
  };
  const siblings = new Map<string, string[]>();
  for (const e of edges) {
    if (e.type === 'sibling') {
      const group = siblings.get(e.source) ?? [];
      for (const other of group) {
        add(e.target, other, 'sibling');
        add(other, e.target, 'sibling');
      }
      siblings.set(e.source, [...group, e.target]);
    } else if (e.type === 'partner') {
      add(e.source, e.target, 'partner');
      add(e.target, e.source, 'partner');
    } else if (e.type === 'parentChild') {
      const coParent = (e.data as { coParentId?: string } | undefined)?.coParentId;
      for (const parent of coParent ? [e.source, coParent] : [e.source]) {
        add(e.target, parent, 'parent'); // the child's relative is a parent
        add(parent, e.target, 'child');
      }
    }
  }
  return out;
}

/** Cards already on the canvas, bucketed by row so a lookup stays cheap. */
function makeOccupancy(dims: PlacementDims) {
  const rows = new Map<number, Point[]>();
  const rowOf = (y: number) => Math.floor(y / dims.height);
  const add = (p: Point) => {
    const r = rowOf(p.y);
    const list = rows.get(r) ?? [];
    list.push(p);
    rows.set(r, list);
  };
  const isFree = (p: Point) => {
    const r = rowOf(p.y);
    for (let k = r - 1; k <= r + 1; k += 1) {
      for (const q of rows.get(k) ?? []) {
        if (Math.abs(q.y - p.y) < dims.height && Math.abs(q.x - p.x) < dims.width + dims.gap) return false;
      }
    }
    return true;
  };
  return { add, isFree };
}

/** The nearest free spot in the same row, trying the preferred side first. */
function nearestFree(
  want: Point,
  isFree: (p: Point) => boolean,
  dims: PlacementDims,
  side: 1 | -1,
): Point {
  if (isFree(want)) return want;
  const step = (dims.width + dims.gap) / 2;
  for (let k = 1; k <= 400; k += 1) {
    for (const dir of [side, -side]) {
      const p = { x: want.x + dir * k * step, y: want.y };
      if (isFree(p)) return p;
    }
  }
  return want;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[s.length >> 1];
}

/**
 * Positions for people who are not in the saved arrangement yet, such as
 * someone just added, placed by the auto-layout rules without moving
 * anyone already on the canvas.
 *
 * `laid` is a fresh auto layout of the whole tree. A new person keeps the
 * offset that layout gives them from a relative who is already placed
 * (partner, else parent, else child), so a new spouse lands beside their
 * partner and a new parent above their child. If that spot is taken, they
 * move along the row to the nearest free one. Someone with no placed
 * relative gets the typical shift between the fresh layout and the saved
 * one, which puts unrelated people beside the tree as auto layout does.
 * `pinned` positions, such as where a draft card was dropped, win.
 *
 * Returns positions for every node in `laid` that `existing` or `pinned`
 * covers or that could be placed. Pure.
 */
export function placeNewNodes(
  laid: Node[],
  existing: ReadonlyMap<string, Point>,
  edges: Edge[],
  dims: PlacementDims,
  pinned: ReadonlyMap<string, Point> = new Map(),
): Map<string, Point> {
  const fresh = new Map(laid.map((n) => [n.id, n.position] as const));
  const placed = new Map<string, Point>();
  const occupancy = makeOccupancy(dims);
  for (const n of laid) {
    const p = existing.get(n.id);
    if (p) {
      placed.set(n.id, p);
      occupancy.add(p);
    }
  }
  const waiting = laid.map((n) => n.id).filter((id) => !placed.has(id));
  if (!waiting.length) return placed;

  for (const id of waiting) {
    const p = pinned.get(id);
    if (p) {
      placed.set(id, p);
      occupancy.add(p);
    }
  }

  const relatives = relativesOf(edges);
  // Typical fresh → saved shift, for people with nobody placed to go by.
  const shared = [...placed.keys()].filter((id) => fresh.has(id) && existing.has(id));
  const drift = {
    x: median(shared.map((id) => placed.get(id)!.x - fresh.get(id)!.x)),
    y: median(shared.map((id) => placed.get(id)!.y - fresh.get(id)!.y)),
  };

  // Place in waves, so a new person can go by a relative placed in the same
  // update (a new couple, a new parent and grandparent).
  let pending = waiting.filter((id) => !placed.has(id));
  while (pending.length) {
    const next: string[] = [];
    let progressed = false;
    for (const id of pending) {
      const mine = fresh.get(id)!;
      const known = (relatives.get(id) ?? []).filter((r) => placed.has(r.id) && fresh.has(r.id));
      if (!known.length) {
        next.push(id);
        continue;
      }
      known.sort((a, b) => PREFERENCE.indexOf(a.as) - PREFERENCE.indexOf(b.as));
      const anchor = known[0];
      const theirs = fresh.get(anchor.id)!;
      const at = placed.get(anchor.id)!;
      const want = { x: at.x + (mine.x - theirs.x), y: at.y + (mine.y - theirs.y) };
      const side: 1 | -1 = mine.x >= theirs.x ? 1 : -1;
      const p = nearestFree(want, occupancy.isFree, dims, side);
      placed.set(id, p);
      occupancy.add(p);
      progressed = true;
    }
    if (!progressed) {
      // Nobody left has a placed relative: use the overall shift.
      for (const id of next) {
        const mine = fresh.get(id)!;
        const p = nearestFree({ x: mine.x + drift.x, y: mine.y + drift.y }, occupancy.isFree, dims, 1);
        placed.set(id, p);
        occupancy.add(p);
      }
      break;
    }
    pending = next;
  }
  return placed;
}

/**
 * `laid` (a fresh auto layout) with the saved positions applied, and
 * everyone the saved arrangement doesn't cover placed by `placeNewNodes`.
 */
export function withSavedPositions<T extends Node>(
  laid: T[],
  saved: Record<string, Point> | ReadonlyMap<string, Point>,
  edges: Edge[],
  dims: PlacementDims,
  pinned?: ReadonlyMap<string, Point>,
): T[] {
  const existing = saved instanceof Map ? saved : new Map(Object.entries(saved));
  const placed = placeNewNodes(laid, existing, edges, dims, pinned);
  return laid.map((n) => {
    const p = placed.get(n.id);
    return p && (p.x !== n.position.x || p.y !== n.position.y) ? { ...n, position: p } : n;
  });
}
