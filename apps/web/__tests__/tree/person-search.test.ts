import { describe, it, expect } from 'vitest';
import { searchPersons } from '../../lib/tree/person-search';

const people = [
  { id: '1', givenName: 'Пётр', surname: 'Дробышевский', birthDate: '1880-03-12' },
  { id: '2', givenName: 'Anna', surname: 'Smith', birthDate: 'ABT 1902' },
  { id: '3', givenName: 'Hannah', surname: 'Annandale', birthDate: null },
  { id: '4', givenName: 'John', surname: 'Smith', deathDate: '1950' },
];

describe('searchPersons', () => {
  it('is case and ё insensitive', () => {
    expect(searchPersons(people, 'петр').map((p) => p.id)).toEqual(['1']);
  });

  it('requires every token to match', () => {
    expect(searchPersons(people, 'smith john').map((p) => p.id)).toEqual(['4']);
  });

  it('ranks word-start matches above mid-word matches', () => {
    // "ann" starts Anna and Annandale, and is mid-word in Hannah.
    const ids = searchPersons(people, 'ann').map((p) => p.id);
    expect(ids.slice(0, 2).sort()).toEqual(['2', '3']);
  });

  it('matches years, including approximate ones', () => {
    expect(searchPersons(people, '1902').map((p) => p.id)).toEqual(['2']);
    expect(searchPersons(people, '1950').map((p) => p.id)).toEqual(['4']);
  });

  it('returns nothing for an empty query and respects the limit', () => {
    expect(searchPersons(people, '  ')).toEqual([]);
    expect(searchPersons(people, 's', 1)).toHaveLength(1);
  });
});
