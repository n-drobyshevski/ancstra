import { describe, it, expect } from 'vitest';
import type { TreeData } from '@ancstra/shared';
import { buildFan, defaultFanRoot, immediateRelatives, parentIndex, slotAngles } from '@/lib/tree/fan';

const p = (id: string, sex: 'M' | 'F' | 'U', birthDate: string | null = null) => ({
  id, givenName: id, surname: '', sex, isLiving: true, birthDate, deathDate: null,
});

// kid ← (dad, mum); dad ← (grandpa only). Partners listed mother-first on
// purpose: placement must follow sex, not partner order.
const data: TreeData = {
  persons: [p('kid', 'M', '2004'), p('dad', 'M', '1978'), p('mum', 'F', '1978'), p('grandpa', 'M', '1948'), p('sib', 'F', '2006')],
  families: [
    { id: 'f1', partner1Id: 'mum', partner2Id: 'dad' } as TreeData['families'][number],
    { id: 'f0', partner1Id: 'grandpa', partner2Id: null } as TreeData['families'][number],
  ],
  childLinks: [
    { familyId: 'f1', personId: 'kid' },
    { familyId: 'f1', personId: 'sib' },
    { familyId: 'f0', personId: 'dad' },
  ] as TreeData['childLinks'],
};

describe('parentIndex', () => {
  it('places parents by sex regardless of partner order', () => {
    expect(parentIndex(data).get('kid')).toEqual({ father: 'dad', mother: 'mum' });
    expect(parentIndex(data).get('dad')).toEqual({ father: 'grandpa', mother: null });
  });
});

describe('buildFan', () => {
  const slots = buildFan(data, 'kid', 3);
  const at = (g: number, i: number) => slots.find((s) => s.generation === g && s.index === i);

  it('fills known ancestors with father on the even index', () => {
    expect(at(1, 0)?.personId).toBe('dad');
    expect(at(1, 1)?.personId).toBe('mum');
    expect(at(2, 0)?.personId).toBe('grandpa');
  });

  it('keeps empty slots for missing parents of known people, with the child to add them to', () => {
    expect(at(2, 1)).toMatchObject({ personId: null, childId: 'dad', role: 'mother' });
    expect(at(2, 2)).toMatchObject({ personId: null, childId: 'mum', role: 'father' });
  });

  it('draws nothing above an unknown person', () => {
    // Generation 3 only has slots above grandpa (the one known person in gen 2).
    expect(slots.filter((s) => s.generation === 3).map((s) => s.index)).toEqual([0, 1]);
  });
});

describe('defaultFanRoot', () => {
  it('picks the person with the most ancestors, youngest first', () => {
    // kid and sib both have 3 ancestors; sib is younger.
    expect(defaultFanRoot(data)?.id).toBe('sib');
  });
});

describe('slotAngles', () => {
  it('splits the circle: father left half, mother right half', () => {
    expect(slotAngles(1, 0)).toEqual({ start: -180, end: 0 });
    expect(slotAngles(1, 1)).toEqual({ start: 0, end: 180 });
    expect(slotAngles(2, 3)).toEqual({ start: 90, end: 180 });
  });
});

describe('immediateRelatives', () => {
  it('lists parents, then partners, then children oldest first', () => {
    expect(immediateRelatives(data, 'dad').map((r) => [r.person.id, r.kind])).toEqual([
      ['grandpa', 'father'],
      ['mum', 'partner'],
      ['kid', 'son'],
      ['sib', 'daughter'],
    ]);
  });
});

describe('parentIndex with messy families', () => {
  it('merges a one-parent family with the couple and skips partners not in the tree', () => {
    const messy: TreeData = {
      persons: [p('kid', 'F'), p('dad', 'M'), p('mum', 'F')],
      families: [
        { id: 'ghost', partner1Id: 'deleted-person', partner2Id: null } as TreeData['families'][number],
        { id: 'solo', partner1Id: 'dad', partner2Id: null } as TreeData['families'][number],
        { id: 'couple', partner1Id: 'mum', partner2Id: 'dad' } as TreeData['families'][number],
      ],
      childLinks: [
        { familyId: 'ghost', personId: 'kid' },
        { familyId: 'solo', personId: 'kid' },
        { familyId: 'couple', personId: 'kid' },
      ] as TreeData['childLinks'],
    };
    expect(parentIndex(messy).get('kid')).toEqual({ father: 'dad', mother: 'mum' });
  });
});
