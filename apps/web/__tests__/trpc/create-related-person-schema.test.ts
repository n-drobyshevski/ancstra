import { describe, it, expect } from 'vitest';
import { createRelatedPersonSchema } from '@/server/api/routers/person/_shared';

const base = { givenName: 'Ivan', surname: 'Sidorov', sex: 'M', relation: 'father', ofPersonId: 'p1' };

describe('createRelatedPersonSchema isLiving', () => {
  // The /persons/new form posts FormData to a server action, so booleans
  // arrive as strings. This used to fail validation and drop the save.
  it.each([
    ['true', true],
    ['false', false],
    ['on', true],
    [true, true],
    [false, false],
  ])('reads %j as %s', (input, expected) => {
    const parsed = createRelatedPersonSchema.parse({ ...base, isLiving: input });
    expect(parsed.isLiving).toBe(expected);
  });

  // Nobody said anything: the status is worked out from the dates.
  it.each([[{}], [{ isLiving: '' }]])('leaves %j open', (extra) => {
    expect(createRelatedPersonSchema.parse({ ...base, ...extra }).isLiving).toBeUndefined();
  });
});
