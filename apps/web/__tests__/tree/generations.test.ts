import { describe, it, expect } from 'vitest';
import type { TreeData, PersonListItem } from '@ancstra/shared';
import { buildFamilyIndex, computeGenerations } from '../../lib/tree/generations';
import { pushTrail } from '../../lib/tree/use-tree-navigation';

const person = (id: string): PersonListItem => ({
  id, givenName: id, surname: 'X', sex: 'U', isLiving: false,
});

// gp1 + gp2 → dad ; dad + mum → me, sis ; me + spouse → kid ; stranger unconnected
const data: TreeData = {
  persons: ['gp1', 'gp2', 'dad', 'mum', 'me', 'sis', 'spouse', 'kid', 'stranger'].map(person),
  families: [
    { id: 'f0', partner1Id: 'gp1', partner2Id: 'gp2', relationshipType: 'married', validationStatus: 'confirmed' },
    { id: 'f1', partner1Id: 'dad', partner2Id: 'mum', relationshipType: 'married', validationStatus: 'confirmed' },
    { id: 'f2', partner1Id: 'me', partner2Id: 'spouse', relationshipType: 'married', validationStatus: 'confirmed' },
  ],
  childLinks: [
    { familyId: 'f0', personId: 'dad', validationStatus: 'confirmed' },
    { familyId: 'f1', personId: 'me', validationStatus: 'confirmed' },
    { familyId: 'f1', personId: 'sis', validationStatus: 'confirmed' },
    { familyId: 'f2', personId: 'kid', validationStatus: 'confirmed' },
  ],
};

describe('computeGenerations', () => {
  it('assigns generations relative to the home person', () => {
    const g = computeGenerations(data, 'me');
    expect(g.get('me')).toBe(0);
    expect(g.get('sis')).toBe(0);
    expect(g.get('spouse')).toBe(0);
    expect(g.get('dad')).toBe(-1);
    expect(g.get('mum')).toBe(-1);
    expect(g.get('gp1')).toBe(-2);
    expect(g.get('gp2')).toBe(-2);
    expect(g.get('kid')).toBe(1);
  });

  it('gives the same result with a prebuilt family index, reused across home people', () => {
    const index = buildFamilyIndex(data);
    for (const home of ['me', 'gp1', 'kid', 'stranger']) {
      expect(computeGenerations(data, home, index)).toEqual(computeGenerations(data, home));
    }
  });

  it('leaves unconnected people out', () => {
    expect(computeGenerations(data, 'me').has('stranger')).toBe(false);
  });

  it('returns an empty map for an unknown home id', () => {
    expect(computeGenerations(data, 'nobody').size).toBe(0);
  });
});

describe('pushTrail', () => {
  it('appends, skips an immediate repeat, and moves a revisit to the end', () => {
    expect(pushTrail([], 'a')).toEqual(['a']);
    expect(pushTrail(['a'], 'a')).toEqual(['a']);
    expect(pushTrail(['a', 'b'], 'a')).toEqual(['b', 'a']);
  });

  it('keeps only the newest entries', () => {
    expect(pushTrail(['a', 'b', 'c'], 'd', 3)).toEqual(['b', 'c', 'd']);
  });
});
