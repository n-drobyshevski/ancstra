import { describe, it, expect } from 'vitest';
import { yearLabel, lifespanParts } from '../../lib/tree/lifespan';

describe('yearLabel', () => {
  it('extracts the year from ISO and GEDCOM dates', () => {
    expect(yearLabel('1880-03-12')).toBe('1880');
    expect(yearLabel('12 MAR 1880')).toBe('1880');
    expect(yearLabel('1880')).toBe('1880');
  });

  it('marks qualified dates', () => {
    expect(yearLabel('ABT 1880')).toBe('~1880');
    expect(yearLabel('est. 1880')).toBe('~1880');
    expect(yearLabel('BET 1880 AND 1885')).toBe('~1880');
    expect(yearLabel('BEF 1880')).toBe('<1880');
    expect(yearLabel('AFT 1880')).toBe('>1880');
  });

  it('returns null when there is no year', () => {
    expect(yearLabel(null)).toBeNull();
    expect(yearLabel('')).toBeNull();
    expect(yearLabel('spring')).toBeNull();
  });
});

describe('lifespanParts', () => {
  it('covers each combination', () => {
    expect(lifespanParts('1842', '1907', false)).toEqual({ kind: 'range', birth: '1842', death: '1907' });
    expect(lifespanParts('1952', null, true)).toEqual({ kind: 'living', birth: '1952' });
    expect(lifespanParts('1842', null, false)).toEqual({ kind: 'born', birth: '1842' });
    expect(lifespanParts(null, '1907', false)).toEqual({ kind: 'died', death: '1907' });
    expect(lifespanParts(null, null, true)).toEqual({ kind: 'none' });
  });
});
