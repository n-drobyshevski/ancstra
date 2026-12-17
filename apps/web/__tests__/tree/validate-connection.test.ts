import { describe, it, expect } from 'vitest';
import type { TreeData, PersonListItem } from '@ancstra/shared';
import { validateConnection } from '../../components/tree/tree-utils';

const person = (id: string): PersonListItem => ({
  id, givenName: id, surname: 'X', sex: 'U', isLiving: false,
});

const data: TreeData = {
  persons: ['mom', 'dad', 'step', 'kid'].map(person),
  families: [
    { id: 'f1', partner1Id: 'mom', partner2Id: 'dad', relationshipType: 'married', validationStatus: 'confirmed' },
  ],
  childLinks: [{ familyId: 'f1', personId: 'kid', validationStatus: 'confirmed' }],
};

describe('validateConnection — parent limit', () => {
  it('rejects a third parent', () => {
    expect(validateConnection(data, 'step', 'kid', 'parentChild')).toEqual({
      valid: false,
      error: 'This person already has two parents',
    });
  });

  it('allows a first or second parent', () => {
    const oneParent: TreeData = {
      ...data,
      families: [{ ...data.families[0], partner2Id: null }],
    };
    expect(validateConnection(oneParent, 'step', 'kid', 'parentChild').valid).toBe(true);
  });

  it('still reports an existing link as a duplicate', () => {
    expect(validateConnection(data, 'mom', 'kid', 'parentChild').error)
      .toBe('This parent-child relationship already exists');
  });
});
