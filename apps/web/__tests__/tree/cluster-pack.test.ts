import { describe, it, expect } from 'vitest';
import type { ChildLink, FamilyRecord, PersonListItem, TreeData } from '@ancstra/shared';
import { packClusters } from '../../components/tree/cluster-pack';
import { applyDagreLayout, treeDataToFlow } from '../../components/tree/tree-utils';

describe('packClusters', () => {
  const items = [{ w: 1000, h: 800 }, ...Array.from({ length: 15 }, (_, i) => ({ w: 120 + (i % 4) * 100, h: 100 + (i % 3) * 90 }))];

  it('keeps the main cluster at the origin and is deterministic', () => {
    const a = packClusters(items, { gap: 40 });
    expect(a.positions[0]).toEqual({ x: 0, y: 0 });
    expect(packClusters(items, { gap: 40 })).toEqual(a);
  });

  it('does not overlap and keeps the gap', () => {
    const p = packClusters(items, { gap: 40 }).positions;
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        const apart =
          p[i].x + items[i].w + 40 <= p[j].x + 1e-6 ||
          p[j].x + items[j].w + 40 <= p[i].x + 1e-6 ||
          p[i].y + items[i].h + 40 <= p[j].y + 1e-6 ||
          p[j].y + items[j].h + 40 <= p[i].y + 1e-6;
        expect(apart).toBe(true);
      }
    }
  });

  it('lands near the target aspect ratio for 1 big + 15 small', () => {
    const p = packClusters(items, { gap: 40 }).positions;
    const w = Math.max(...items.map((it, i) => p[i].x + it.w));
    const h = Math.max(...items.map((it, i) => p[i].y + it.h));
    expect(w / h).toBeGreaterThan(1.2);
    expect(w / h).toBeLessThan(2.1);
  });

  it('adding a small cluster at the end moves few others and never the main one', () => {
    const before = packClusters(items, { gap: 40 }).positions;
    const after = packClusters([...items, { w: 120, h: 100 }], { gap: 40 }).positions;
    expect(after[0]).toEqual(before[0]);
    const moved = before.filter((p, i) => p.x !== after[i].x || p.y !== after[i].y).length;
    expect(moved).toBeLessThanOrEqual(Math.ceil(items.length / 2));
  });

  it('fills the space under a wide main cluster', () => {
    const wide = [{ w: 3000, h: 500 }, ...Array.from({ length: 12 }, () => ({ w: 400, h: 300 }))];
    const { positions: p } = packClusters(wide, { gap: 100 });
    // Six fit in a row under the main cluster, so nothing sticks out sideways.
    expect(Math.max(...wide.map((it, i) => p[i].x + it.w))).toBe(3000);
    expect(Math.max(...wide.map((it, i) => p[i].y + it.h))).toBe(500 + 2 * (100 + 300));
  });

  it('shapes the block of single cards to the space that is left', () => {
    const block = { count: 37, w: 240, h: 70, gapX: 80, gapY: 40 };
    const { singles } = packClusters([{ w: 5000, h: 1000 }], { gap: 160 }, block);
    // As many columns as fit under the main cluster, not a square beside it.
    expect(singles).toMatchObject({ x: 0, y: 1160 });
    expect(singles!.columns * (240 + 80) - 80).toBeLessThanOrEqual(5000);
    expect(Math.ceil(37 / singles!.columns)).toBeLessThanOrEqual(4);
  });

  it('packs single cards when there is nothing else', () => {
    const { positions, singles } = packClusters([], { gap: 40 }, { count: 30, w: 240, h: 70, gapX: 80, gapY: 40 });
    expect(positions).toEqual([]);
    expect(singles).toMatchObject({ x: 0, y: 0 });
    expect(singles!.columns).toBeGreaterThan(1);
    expect(singles!.columns).toBeLessThan(30);
  });
});

const person = (id: string, sex: 'M' | 'F'): PersonListItem => ({
  id, givenName: id, surname: id, sex, isLiving: false, birthDate: null,
});

/** Couple (p{n}a, p{n}b) with `kids` children. */
function cluster(data: { p: PersonListItem[]; f: FamilyRecord[]; c: ChildLink[] }, key: string, kids: number, single = false) {
  data.p.push(person(`${key}a`, 'F'));
  if (!single) data.p.push(person(`${key}b`, 'M'));
  data.f.push({ id: `f${key}`, partner1Id: `${key}a`, partner2Id: single ? null : `${key}b`, relationshipType: 'married', validationStatus: 'confirmed' });
  for (let k = 0; k < kids; k += 1) {
    data.p.push(person(`${key}k${k}`, 'M'));
    data.c.push({ familyId: `f${key}`, personId: `${key}k${k}`, validationStatus: 'confirmed' });
  }
}

function dataset(extra: string[]): TreeData {
  const d = { p: [] as PersonListItem[], f: [] as FamilyRecord[], c: [] as ChildLink[] };
  // Main: a chain of 5 generations with 2 kids each along one line.
  let parent = 'm0';
  cluster(d, 'm0', 2);
  for (let g = 1; g < 5; g += 1) {
    const key = `m${g}`;
    d.p.push(person(`${key}a`, 'F'));
    d.f.push({ id: `f${key}`, partner1Id: `${parent}k0`, partner2Id: `${key}a`, relationshipType: 'married', validationStatus: 'confirmed' });
    for (let k = 0; k < 2; k += 1) {
      d.p.push(person(`${key}k${k}`, 'M'));
      d.c.push({ familyId: `f${key}`, personId: `${key}k${k}`, validationStatus: 'confirmed' });
    }
    parent = key;
  }
  cluster(d, 's1', 9, true);
  cluster(d, 's2', 2);
  cluster(d, 's3', 2);
  for (const e of extra) cluster(d, e, 1, true);
  return { persons: d.p, families: d.f, childLinks: d.c } as unknown as TreeData;
}

function place(data: TreeData) {
  const { nodes, edges } = treeDataToFlow(data, { genealogicalOrdering: true });
  const laid = applyDagreLayout(nodes, edges, undefined, 'compact', { genealogicalOrdering: true });
  return new Map(laid.map((n) => [n.id, n.position]));
}

describe('layoutFamilies cluster packing', () => {
  it('is deterministic, stacks small clusters instead of one row, and keeps the main tree still', () => {
    const base = dataset(['x1', 'x2', 'x3']);
    const a = place(base);
    expect(place(base)).toEqual(a);
    const ys = new Set([...a.values()].map((p) => Math.round(p.y)));
    expect(ys.size).toBeGreaterThan(5); // more rows than the main tree's own generations
    const withMore = place(dataset(['x1', 'x2', 'x3', 'x4']));
    for (const id of ['m0a', 'm0b', 'm4k1']) expect(withMore.get(id)).toEqual(a.get(id));
  });
});
