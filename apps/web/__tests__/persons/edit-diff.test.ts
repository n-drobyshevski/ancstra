import { describe, expect, it } from 'vitest';
import type { Person } from '@ancstra/shared';
import { personEditBody, personEditConflict, personFieldValues } from '@/lib/persons/edit-diff';

const initial = personFieldValues({
  id: 'p1', givenName: 'Anna', surname: 'Testova', sex: 'F', isLiving: false,
  birthDate: '1850', birthPlace: null, notes: null,
} as unknown as Person);

describe('personEditBody', () => {
  it('sends only the changed fields, with what they held before', () => {
    expect(personEditBody(initial, { ...initial, birthDate: '1851', isLiving: true })).toEqual({
      birthDate: '1851', isLiving: true, base: { birthDate: '1850', isLiving: false },
    });
  });
  it('can clear a field and fill an empty one', () => {
    expect(personEditBody(initial, { ...initial, birthDate: '', notes: 'x' })).toEqual({
      birthDate: '', notes: 'x', base: { birthDate: '1850', notes: '' },
    });
  });
  it('is null when nothing changed, spaces aside', () => {
    expect(personEditBody(initial, { ...initial, surname: ' Testova ' })).toBeNull();
  });
});

describe('personEditConflict', () => {
  const current = { id: 'p1' };
  it('reads a refused edit', () => {
    expect(personEditConflict(409, { fields: ['notes'], current })).toEqual({ fields: ['notes'], current });
  });
  it('ignores every other answer', () => {
    expect(personEditConflict(200, { fields: ['notes'], current })).toBeNull();
    expect(personEditConflict(409, { fields: [], current })).toBeNull();
    expect(personEditConflict(409, null)).toBeNull();
  });
});
