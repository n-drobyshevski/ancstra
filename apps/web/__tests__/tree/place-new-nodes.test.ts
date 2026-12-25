import { describe, it, expect } from 'vitest';
import type { ChildLink, FamilyRecord, PersonListItem, TreeData } from '@ancstra/shared';
import { applyDagreLayout, cardSpacing, treeDataToFlow } from '@/components/tree/tree-utils';
import { placeNewNodes, type Point } from '@/lib/tree/place-new-nodes';

const P = (id: string, sex: 'M' | 'F', by: number) =>
  ({ id, givenName: id, surname: '', sex, isLiving: false, birthDate: String(by) }) as PersonListItem;
const F = (id: string, a: string | null, b: string | null) =>
  ({ id, partner1Id: a, partner2Id: b, relationshipType: 'married', validationStatus: 'confirmed' }) as FamilyRecord;
const L = (familyId: string, personId: string) => ({ familyId, personId, validationStatus: 'confirmed' }) as ChildLink;

const dims = cardSpacing('wide');
const base: TreeData = {
  persons: [P('dad', 'M', 1930), P('mum', 'F', 1932), P('k1', 'M', 1955), P('k2', 'F', 1957), P('k2h', 'M', 1955), P('gk', 'F', 1980)],
  families: [F('f', 'dad', 'mum'), F('g', 'k2h', 'k2')],
  childLinks: [L('f', 'k1'), L('f', 'k2'), L('g', 'gk')],
};

function laidOut(data: TreeData) {
  const { nodes, edges } = treeDataToFlow(data);
  return { laid: applyDagreLayout(nodes, edges, undefined, 'wide'), edges };
}

/** The base tree as the user arranged it: auto layout, then moved by `shift`. */
function savedArrangement(shift: Point = { x: 0, y: 0 }) {
  const { laid } = laidOut(base);
  return new Map(laid.map((n) => [n.id, { x: n.position.x + shift.x, y: n.position.y + shift.y }] as const));
}

function add(data: Partial<TreeData>, saved = savedArrangement()) {
  const tree: TreeData = {
    persons: [...base.persons, ...(data.persons ?? [])],
    families: [...base.families, ...(data.families ?? [])],
    childLinks: [...base.childLinks, ...(data.childLinks ?? [])],
  };
  const { laid, edges } = laidOut(tree);
  return { placed: placeNewNodes(laid, saved, edges, dims), saved };
}

function overlapsAnyone(id: string, placed: Map<string, Point>) {
  const me = placed.get(id)!;
  return [...placed].some(
    ([other, p]) => other !== id && Math.abs(p.y - me.y) < dims.height && Math.abs(p.x - me.x) < dims.width,
  );
}

describe('placing a new person', () => {
  it('leaves everyone already on the canvas where they are', () => {
    const { placed, saved } = add({ persons: [P('k3', 'M', 1960)], childLinks: [L('f', 'k3')] });
    for (const [id, p] of saved) expect(placed.get(id)).toEqual(p);
  });

  it('puts a new spouse beside their partner, on the same row, over nobody', () => {
    const { placed } = add({ persons: [P('k1w', 'F', 1956)], families: [F('h', 'k1', 'k1w')] });
    expect(placed.get('k1w')!.y).toBe(placed.get('k1')!.y);
    expect(Math.abs(placed.get('k1w')!.x - placed.get('k1')!.x)).toBeLessThanOrEqual(dims.width + dims.gap + 1);
    expect(overlapsAnyone('k1w', placed)).toBe(false);
  });

  it('puts a new parent on the row above their child, over nobody', () => {
    const { placed } = add({ persons: [P('gf', 'M', 1900)], families: [F('p', 'gf', null)], childLinks: [L('p', 'dad')] });
    expect(placed.get('gf')!.y).toBeLessThan(placed.get('dad')!.y);
    expect(overlapsAnyone('gf', placed)).toBe(false);
  });

  it('puts a new child on their siblings’ row, over nobody', () => {
    const { placed } = add({ persons: [P('k3', 'M', 1960)], childLinks: [L('f', 'k3')] });
    expect(placed.get('k3')!.y).toBe(placed.get('k1')!.y);
    expect(overlapsAnyone('k3', placed)).toBe(false);
  });

  it('follows the family when the user has moved the whole tree', () => {
    const saved = savedArrangement({ x: 900, y: 400 });
    const { placed } = add({ persons: [P('k1w', 'F', 1956)], families: [F('h', 'k1', 'k1w')] }, saved);
    expect(placed.get('k1w')!.y).toBe(placed.get('k1')!.y);
    expect(Math.abs(placed.get('k1w')!.x - placed.get('k1')!.x)).toBeLessThanOrEqual(dims.width + dims.gap + 1);
  });

  it('places a new couple and their child together, each by a relative', () => {
    const { placed } = add({
      persons: [P('k1w', 'F', 1956), P('k1c', 'M', 1982)],
      families: [F('h', 'k1', 'k1w')],
      childLinks: [L('h', 'k1c')],
    });
    expect(placed.get('k1c')!.y).toBeGreaterThan(placed.get('k1')!.y);
    for (const id of ['k1w', 'k1c']) expect(overlapsAnyone(id, placed)).toBe(false);
  });

  it('puts someone with no relatives beside the tree, over nobody', () => {
    const { placed } = add({ persons: [P('loner', 'F', 1950)] });
    expect(overlapsAnyone('loner', placed)).toBe(false);
  });

  it('keeps a pinned spot, such as where a draft was dropped', () => {
    const tree = { ...base, persons: [...base.persons, P('new', 'F', 1990)] };
    const { laid, edges } = laidOut(tree);
    const placed = placeNewNodes(laid, savedArrangement(), edges, dims, new Map([['new', { x: 5, y: 7 }]]));
    expect(placed.get('new')).toEqual({ x: 5, y: 7 });
  });
});
