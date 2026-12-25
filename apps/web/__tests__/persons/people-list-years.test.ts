import { describe, it, expect } from 'vitest';
import { yearsOf } from '@/components/persons/person-mobile-card';
import { compactLifespan } from '@/components/tree/tree-table-columns';

const person = (birthDate: string | null, deathDate: string | null) =>
  ({ id: 'p', givenName: 'A', surname: 'B', sex: 'U', isLiving: false, birthDate, deathDate }) as never;

describe('People list year labels keep the qualifier', () => {
  it('mobile card', () => {
    expect(yearsOf(person(null, 'before 1561'), 'b.', 'd.')).toBe('d. <1561');
    expect(yearsOf(person(null, 'BEF 1561'), 'b.', 'd.')).toBe('d. <1561');
    expect(yearsOf(person('about 1500', 'до 1561'), 'b.', 'd.')).toBe('~1500–<1561');
    expect(yearsOf(person('1948', '2020'), 'b.', 'd.')).toBe('1948–2020');
    expect(yearsOf(person('after 1978', null), 'b.', 'd.')).toBe('b. >1978');
  });

  it('tree table', () => {
    const s = { living: 'Living', birthPrefix: (y: string) => `b. ${y}`, deathPrefix: (y: string) => `d. ${y}`, emDash: '—' };
    expect(compactLifespan(null, 'before 1561', false, s)).toBe('d. <1561');
    expect(compactLifespan('1842', '1917', false, s)).toBe('1842 – 1917');
    expect(compactLifespan('abt 1842', null, true, s)).toBe('~1842 – Living');
    expect(compactLifespan(null, null, false, s)).toBe('—');
  });
});
