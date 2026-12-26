import { describe, expect, it } from 'vitest';
import type { PersonListItem, TreeData } from '@ancstra/shared';
import {
  ArrangementError,
  editArrangement,
  makeAutoLayout,
  overlaps,
  readArrangement,
  type Arrangement,
  type ArrangementEdits,
} from '@/lib/tree/edit-arrangement';

const person = (id: string, sex: 'M' | 'F' = 'M'): PersonListItem => ({
  id, givenName: id, surname: 'Test', sex, isLiving: false, birthDate: '1900', deathDate: '1970',
} as PersonListItem);

/**
 * dad + mum: ann, ben, cay. ben + eve: fay, gus. cay + hal: ivy.
 */
const data: TreeData = {
  persons: [person('dad'), person('mum', 'F'), person('ann', 'F'), person('ben'), person('cay', 'F'), person('eve', 'F'),
    person('fay', 'F'), person('gus'), person('hal'), person('ivy', 'F')],
  families: [
    { id: 'f1', partner1Id: 'dad', partner2Id: 'mum', relationshipType: 'married', validationStatus: 'confirmed' },
    { id: 'f2', partner1Id: 'ben', partner2Id: 'eve', relationshipType: 'married', validationStatus: 'confirmed' },
    { id: 'f3', partner1Id: 'hal', partner2Id: 'cay', relationshipType: 'married', validationStatus: 'confirmed' },
  ],
  childLinks: [
    ...['ann', 'ben', 'cay'].map((personId, childOrder) => ({ familyId: 'f1', personId, childOrder, validationStatus: 'confirmed' })),
    ...['fay', 'gus'].map((personId, childOrder) => ({ familyId: 'f2', personId, childOrder, validationStatus: 'confirmed' })),
    { familyId: 'f3', personId: 'ivy', childOrder: 0, validationStatus: 'confirmed' },
  ],
} as unknown as TreeData;

const auto = makeAutoLayout(data, { genealogicalOrdering: true });
const start = readArrangement(auto, { version: 2, positions: {} } as never);
const edit = (edits: ArrangementEdits, before: Arrangement = start) => editArrangement(data, auto, before, edits);
const leftToRight = (a: Arrangement, ids: string[]) => [...ids].sort((p, q) => a.positions.get(p)!.x - a.positions.get(q)!.x);

describe('readArrangement', () => {
  it('has a place for everyone, also for people the saved layout does not know', () => {
    const known = readArrangement(auto, { positions: { dad: { x: 5000, y: 10 } } } as never);
    expect(known.positions.get('dad')).toEqual({ x: 5000, y: 10 });
    expect([...known.positions.keys()].sort()).toEqual(data.persons.map((p) => p.id).sort());
    expect(overlaps(known.positions, new Set(known.positions.keys()), 'wide')).toEqual([]);
  });
});

describe('order', () => {
  it('puts whole branches in the order given, without overlaps and at the same height', () => {
    const wanted = leftToRight(start, ['ann', 'ben', 'cay']).reverse();
    const { after, moved } = edit({ order: [{ personIds: wanted, include: 'descendants' }] });
    expect(leftToRight(after, ['ann', 'ben', 'cay'])).toEqual(wanted);
    for (const [id, at] of after.positions) expect(at.y).toBe(start.positions.get(id)!.y);
    expect(overlaps(after.positions, moved, after.nodeStyle)).toEqual([]);
    // Families stay together: the shape of a branch doesn't change.
    for (const [a, b] of [['ben', 'eve'], ['ben', 'fay'], ['ben', 'gus'], ['cay', 'hal'], ['cay', 'ivy']]) {
      const gap = (s: Arrangement) => s.positions.get(a)!.x - s.positions.get(b)!.x;
      expect(gap(after)).toBeCloseTo(gap(start));
    }
    expect(moved.has('dad') || moved.has('mum')).toBe(false);
  });

  it('swaps single cards in the room they take', () => {
    const [first, second] = leftToRight(start, ['fay', 'gus']);
    const { after, change } = edit({ order: [{ personIds: [second, first] }] });
    expect(after.positions.get(second)).toEqual(start.positions.get(first));
    expect(after.positions.get(first)).toEqual(start.positions.get(second));
    expect(Object.keys(change.positions!).sort()).toEqual(['fay', 'gus']);
  });

  it('changes nothing when the order is right already', () => {
    expect(edit({ order: [{ personIds: leftToRight(start, ['ann', 'ben', 'cay']) }] }).change).toEqual({});
  });

  it('refuses to pull someone out of a branch that moves as a whole', () => {
    expect(() => edit({ order: [{ personIds: ['ben', 'fay'], include: 'descendants' }] })).toThrow(/fay belongs to the branch of ben/);
    expect(() => edit({ order: [{ personIds: ['fay', 'ben'], include: 'descendants' }] })).toThrow(/fay belongs to the branch of ben/);
    expect(() => edit({ order: [{ personIds: ['ben', 'eve'], include: 'descendants' }] })).toThrow(/eve belongs/);
    // Without the branch, partners can change sides.
    const [l, r] = leftToRight(start, ['ben', 'eve']);
    expect(leftToRight(edit({ order: [{ personIds: [r, l] }] }).after, ['ben', 'eve'])).toEqual([r, l]);
  });

  it('refuses one person, the same person twice, and a fan', () => {
    expect(() => edit({ order: [{ personIds: ['ann'] }] })).toThrow(ArrangementError);
    expect(() => edit({ order: [{ personIds: ['ann', 'ann'] }] })).toThrow(/two different/);
    expect(() => edit({ arrange: 'fan', order: [{ personIds: ['ann', 'ben'] }] })).toThrow(/fan/);
  });
});

describe('move', () => {
  it('puts the first card there and keeps the others at their distance', () => {
    const { after, moved } = edit({ move: [{ personIds: ['ben'], include: 'descendants', to: { x: 9000, y: 700 } }] });
    expect(after.positions.get('ben')).toEqual({ x: 9000, y: 700 });
    expect([...moved].sort()).toEqual(['ben', 'eve', 'fay', 'gus']);
    const d = (s: Arrangement) => s.positions.get('gus')!.y - s.positions.get('ben')!.y;
    expect(d(after)).toBe(d(start));
  });

  it('shifts only the named cards without include', () => {
    const { moved, after } = edit({ move: [{ personIds: ['ann', 'ivy'], by: { x: -10, y: 5 } }] });
    expect([...moved].sort()).toEqual(['ann', 'ivy']);
    expect(after.positions.get('ann')!.x).toBe(start.positions.get('ann')!.x - 10);
  });

  it('brings ancestors along', () => {
    const { moved } = edit({ move: [{ personIds: ['fay'], include: 'ancestors', by: { x: 1, y: 0 } }] });
    expect([...moved].sort()).toEqual(['ben', 'dad', 'eve', 'fay', 'mum']);
  });

  it('reports cards that end up on top of each other', () => {
    const { after, moved } = edit({ move: [{ personIds: ['ann'], to: { ...start.positions.get('ivy')! } }] });
    expect(overlaps(after.positions, moved, 'wide').map((p) => [...p].sort())).toEqual([['ann', 'ivy']]);
  });
});

describe('arrange', () => {
  it('goes back to the automatic positions and keeps colours and card size', () => {
    const messy: Arrangement = {
      ...start, colors: { ann: 'rose' }, fan: { cx: 1, cy: 2 },
      positions: new Map([...start.positions].map(([id]) => [id, { x: 0, y: 0 }])),
    };
    const { after, change } = edit({ arrange: 'rows' }, messy);
    expect(after.positions).toEqual(start.positions);
    expect(change.fan).toBeNull();
    expect(change).not.toHaveProperty('colors');
    expect(after.colors).toEqual({ ann: 'rose' });
  });

  it('bends the rows into a fan', () => {
    const { change, after } = edit({ arrange: 'fan' });
    expect(change.fan).toMatchObject({ cx: expect.any(Number), cy: expect.any(Number) });
    expect(after.positions).not.toEqual(start.positions);
  });
});

describe('colour', () => {
  it('colours a branch without partners, and later entries win', () => {
    const { change, coloured } = edit({ colour: [{ personIds: ['dad'], include: 'descendants', colour: 'moss' }, { personIds: ['ivy'], colour: 'plum' }] });
    expect(change.colors).toEqual({ dad: 'moss', ann: 'moss', ben: 'moss', cay: 'moss', fay: 'moss', gus: 'moss', ivy: 'plum' });
    expect(coloured.size).toBe(7);
    expect(change).not.toHaveProperty('positions');
  });

  it('takes colours off and says nothing about cards that already look right', () => {
    const before = { ...start, colors: { ann: 'rose', ben: 'sky' } } as Arrangement;
    const { change, after } = edit({ colour: [{ personIds: ['ann', 'fay'], colour: null }, { personIds: ['ben'], colour: 'sky' }] }, before);
    expect(change).toEqual({ colors: { ann: null } });
    expect(after.colors).toEqual({ ben: 'sky' });
  });
});

it('names every unknown person and changes nothing', () => {
  expect(() => edit({ colour: [{ personIds: ['ann', 'who'], colour: 'sky' }], move: [{ personIds: ['nobody'], by: { x: 1, y: 1 } }] })).toThrow(/nobody.*who|who.*nobody/);
});
