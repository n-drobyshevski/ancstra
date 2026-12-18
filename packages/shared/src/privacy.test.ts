import { describe, it, expect } from 'vitest';
import { LIVING_LABEL, maskedName, nameOrId } from './privacy';

const dead = { id: 'p-1', isLiving: false, givenName: 'Anna', surname: 'Exampleson' };
const alive = { ...dead, isLiving: true };

describe('privacy name rules', () => {
  it('maskedName shows the label for a living person and the name otherwise', () => {
    expect(maskedName(alive)).toBe(LIVING_LABEL);
    expect(maskedName(dead)).toBe('Anna Exampleson');
    expect(maskedName({ id: 'p-2', isLiving: false, givenName: 'Anna', surname: '' })).toBe('Anna');
  });

  it('nameOrId shows the id for a living person, and for a person without a name', () => {
    expect(nameOrId(alive)).toBe('p-1');
    expect(nameOrId(dead)).toBe('Anna Exampleson');
    expect(nameOrId({ id: 'p-3', isLiving: false })).toBe('p-3');
  });
});
