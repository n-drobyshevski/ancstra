import { describe, it, expect } from 'vitest';
import { resolveGroupMembers, matchPlaces, placeMatches, type GroupDef } from '@/lib/tree-groups/resolve';

const places = new Map<string, string[]>([
  ['anna', ['Kirov Hollow, Northvale']],
  ['boris', ['Millbrook', 'Northvale']], // residence in Northvale
  ['clara', ['Millbrook']],
  ['dmitri', ['Нижний Новгород', 'Москва']],
  ['elena', ['Ёлкино, Тверская губ.']],
  ['frida', ['Zürich', 'São Paulo']],
  ['gus', []],
]);

const place = (id: string, q: string | null): GroupDef => ({ id, kind: 'place', placeQuery: q });
const manual = (id: string): GroupDef => ({ id, kind: 'manual', placeQuery: null });

describe('placeMatches / matchPlaces', () => {
  it('ignores case and diacritics', () => {
    expect(placeMatches('zurich', 'ZÜRICH, Switzerland')).toBe(true);
    expect(placeMatches('sao paulo', 'São Paulo')).toBe(true);
  });
  it('is Cyrillic-safe: case, ё/е, and й is not folded into и', () => {
    expect(placeMatches('нижний', 'НИЖНИЙ НОВГОРОД')).toBe(true);
    expect(placeMatches('елкино', 'Ёлкино')).toBe(true);
    expect(placeMatches('нижнии', 'Нижний')).toBe(false);
  });
  it('an empty or blank query matches nothing', () => {
    expect(placeMatches('', 'Anywhere')).toBe(false);
    expect(matchPlaces('   ', places)).toEqual({ personIds: [], places: [] });
  });
  it('returns matching people and the distinct place strings', () => {
    const r = matchPlaces('northvale', places);
    expect(r.personIds).toEqual(['anna', 'boris']);
    expect(r.places).toEqual(['Kirov Hollow, Northvale', 'Northvale']);
  });
});

describe('resolveGroupMembers', () => {
  it('manual group = include rows only; excludes and place query are ignored', () => {
    const out = resolveGroupMembers(
      [{ id: 'g', kind: 'manual', placeQuery: 'northvale' }],
      [
        { groupId: 'g', personId: 'clara', mode: 'include' },
        { groupId: 'g', personId: 'gus', mode: 'exclude' },
      ],
      places,
    );
    expect(out.get('g')).toEqual(['clara']);
  });

  it('place group matches any event place, not just birth', () => {
    const out = resolveGroupMembers([place('g', 'Northvale')], [], places);
    expect(out.get('g')).toEqual(['anna', 'boris']);
  });

  it('place group = matches + includes − excludes; exclude wins over a match', () => {
    const out = resolveGroupMembers(
      [place('g', 'Northvale')],
      [
        { groupId: 'g', personId: 'clara', mode: 'include' },
        { groupId: 'g', personId: 'boris', mode: 'exclude' },
      ],
      places,
    );
    expect(out.get('g')).toEqual(['anna', 'clara']);
  });

  it('a place group with an empty query has only its include rows', () => {
    const out = resolveGroupMembers([place('g', null)], [{ groupId: 'g', personId: 'gus', mode: 'include' }], places);
    expect(out.get('g')).toEqual(['gus']);
  });

  it('a person can be in several groups, and rows of other groups do not leak', () => {
    const out = resolveGroupMembers(
      [place('a', 'millbrook'), manual('b')],
      [{ groupId: 'b', personId: 'boris', mode: 'include' }, { groupId: 'zzz', personId: 'anna', mode: 'include' }],
      places,
    );
    expect(out.get('a')).toEqual(['boris', 'clara']);
    expect(out.get('b')).toEqual(['boris']);
  });

  it('matches Cyrillic place names regardless of case', () => {
    const out = resolveGroupMembers([place('g', 'москва')], [], places);
    expect(out.get('g')).toEqual(['dmitri']);
  });

  it('every group gets an entry, even when empty', () => {
    const out = resolveGroupMembers([manual('x'), place('y', 'nowhere')], [], places);
    expect(out.get('x')).toEqual([]);
    expect(out.get('y')).toEqual([]);
  });
});
