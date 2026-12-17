import { describe, it, expect } from 'vitest';
import type { TreeData } from '@ancstra/shared';
import { buildLifeChart, generationIndex, parseYear, roman } from '@/lib/dashboard/lives';

const person = (id: string, birthDate: string | null, extra: Partial<TreeData['persons'][number]> = {}) => ({
  id, givenName: id, surname: 'X', sex: 'M' as const, isLiving: true, birthDate, deathDate: null, ...extra,
});

// grandpa → dad (+ mum) → two kids; plus an unconnected person.
const data: TreeData = {
  persons: [
    person('grandpa', '1948'),
    person('dad', '1978'),
    person('mum', '29/02/1978', { sex: 'F' }),
    person('kid1', '2002'),
    person('kid2', '2006'),
    person('loner', 'ABT 1890', { isLiving: false, deathDate: '1950' }),
    person('ghost', null),
  ],
  families: [
    { id: 'f1', partner1Id: 'grandpa', partner2Id: null } as TreeData['families'][number],
    { id: 'f2', partner1Id: 'dad', partner2Id: 'mum' } as TreeData['families'][number],
  ],
  childLinks: [
    { familyId: 'f1', personId: 'dad' },
    { familyId: 'f2', personId: 'kid1' },
    { familyId: 'f2', personId: 'kid2' },
  ] as TreeData['childLinks'],
};

describe('parseYear', () => {
  it('reads the year from common formats and flags approximations', () => {
    expect(parseYear('29/02/1948')).toEqual({ year: 1948, approximate: false });
    expect(parseYear('ABT 1890')).toEqual({ year: 1890, approximate: true });
    expect(parseYear('unknown')).toBeNull();
    expect(parseYear(null)).toBeNull();
  });
});

describe('generationIndex', () => {
  it('puts partners on one row and children below, counted from the top', () => {
    const g = generationIndex(data);
    expect(g.get('grandpa')).toBe(0);
    expect(g.get('dad')).toBe(1);
    expect(g.get('mum')).toBe(1);
    expect(g.get('kid1')).toBe(2);
    expect(g.get('loner')).toBe(0);
  });
});

describe('buildLifeChart', () => {
  const chart = buildLifeChart(data, 2026);

  it('groups by generation, sorted by birth, and counts undated people', () => {
    expect(chart.generations.map((g) => g.rows.map((r) => r.id))).toEqual([
      ['loner', 'grandpa'], ['dad', 'mum'], ['kid1', 'kid2'],
    ]);
    expect(chart.undated).toBe(1);
  });

  it('ends living bars today and deceased bars at death', () => {
    const rows = chart.generations.flatMap((g) => g.rows);
    expect(rows.find((r) => r.id === 'grandpa')?.end).toBe(2026);
    expect(rows.find((r) => r.id === 'loner')).toMatchObject({ end: 1950, approximate: true });
  });

  it('rounds the axis to 20-year ticks with room after today', () => {
    expect(chart.fromYear).toBe(1880);
    expect(chart.toYear).toBe(2040);
  });

  it('caps rows per generation and reports the rest', () => {
    const capped = buildLifeChart(data, 2026, 1);
    expect(capped.generations[2]).toMatchObject({ more: 1 });
    expect(capped.generations[2].rows).toHaveLength(1);
  });
});

describe('roman', () => {
  it('converts generation numbers', () => {
    expect([1, 4, 9, 14].map(roman)).toEqual(['I', 'IV', 'IX', 'XIV']);
  });
});
