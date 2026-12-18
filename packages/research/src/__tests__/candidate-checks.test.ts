import { describe, it, expect } from 'vitest';
import { checkParentChild, checkSpouses, type PersonDates } from '../threads/candidate-checks';

const person = (p: Partial<PersonDates>): PersonDates => ({ sex: 'U', birth: null, death: null, marriages: [], ...p });
const verdict = (checks: ReturnType<typeof checkParentChild>, id: string) => checks.find((c) => c.check === id)?.verdict;

describe('checkParentChild', () => {
  const child = person({ birth: '12 May 1880' });

  it('a parent born after the child is impossible', () => {
    expect(verdict(checkParentChild(person({ sex: 'M', birth: '1881' }), child), 'parent_born_before_child')).toBe('impossible');
    expect(verdict(checkParentChild(person({ sex: 'M', birth: '1850' }), child), 'parent_born_before_child')).toBe('ok');
  });

  it('under 12 is impossible; 12 to 14 is unlikely', () => {
    expect(verdict(checkParentChild(person({ sex: 'F', birth: '1870' }), child), 'parent_age_at_birth')).toBe('impossible'); // ~10
    expect(verdict(checkParentChild(person({ sex: 'F', birth: '12 May 1867' }), child), 'parent_age_at_birth')).toBe('unlikely'); // 13
    expect(verdict(checkParentChild(person({ sex: 'F', birth: '1855' }), child), 'parent_age_at_birth')).toBe('ok'); // ~25
  });

  it('a mother over 55 and a father over 70 are impossible', () => {
    expect(verdict(checkParentChild(person({ sex: 'F', birth: '1820' }), child), 'parent_age_at_birth')).toBe('impossible'); // 60
    expect(verdict(checkParentChild(person({ sex: 'M', birth: '1820' }), child), 'parent_age_at_birth')).toBe('ok'); // 60: not past 70
    expect(verdict(checkParentChild(person({ sex: 'M', birth: '1805' }), child), 'parent_age_at_birth')).toBe('impossible'); // 75
  });

  it('with the sex unknown only the limits both sexes share are enforced', () => {
    expect(verdict(checkParentChild(person({ birth: '1820' }), child), 'parent_age_at_birth')).toBe('unknown'); // 60: fine for a father, not a mother
    expect(verdict(checkParentChild(person({ birth: '1805' }), child), 'parent_age_at_birth')).toBe('impossible');
    expect(verdict(checkParentChild(person({ birth: '1855' }), child), 'parent_age_at_birth')).toBe('ok');
  });

  it('a mother who died before the birth is impossible; a father only after a year', () => {
    expect(verdict(checkParentChild(person({ sex: 'F', birth: '1850', death: '1879' }), child), 'parent_alive_at_birth')).toBe('impossible');
    expect(verdict(checkParentChild(person({ sex: 'M', birth: '1850', death: '1870' }), child), 'parent_alive_at_birth')).toBe('impossible'); // > 1 year
    expect(verdict(checkParentChild(person({ sex: 'M', birth: '1850', death: '1879' }), child), 'parent_alive_at_birth')).toBe('unknown'); // may be within a year
    expect(verdict(checkParentChild(person({ sex: 'M', birth: '1850', death: '1 Dec 1879' }), child), 'parent_alive_at_birth')).toBe('ok'); // within a year
    expect(verdict(checkParentChild(person({ sex: 'F', birth: '1850', death: '1 Dec 1879' }), child), 'parent_alive_at_birth')).toBe('impossible');
    expect(verdict(checkParentChild(person({ sex: 'F', birth: '1850', death: '1900' }), child), 'parent_alive_at_birth')).toBe('ok');
  });

  it('missing or unreadable dates are unknown, never a guess', () => {
    const checks = checkParentChild(person({ sex: 'M' }), child);
    expect(checks.every((c) => c.verdict === 'unknown')).toBe(true);
    expect(verdict(checkParentChild(person({ sex: 'M', birth: 'some time ago' }), child), 'parent_age_at_birth')).toBe('unknown');
  });

  it('a loose date is only judged when every reading agrees', () => {
    // "abt 1880" for a parent of a child born 1880: could be 0 years apart (impossible) or older.
    expect(verdict(checkParentChild(person({ sex: 'M', birth: 'bef 1800' }), child), 'parent_age_at_birth')).toBe('impossible'); // at least 80
    expect(verdict(checkParentChild(person({ sex: 'M', birth: 'abt 1855' }), child), 'parent_age_at_birth')).toBe('ok');
    expect(verdict(checkParentChild(person({ sex: 'M', birth: 'aft 1850' }), child), 'parent_age_at_birth')).toBe('unknown'); // no upper bound for the age
  });
});

describe('checkSpouses', () => {
  it('a marriage before age 12 is impossible', () => {
    const a = person({ birth: '1870', marriages: ['1880'] });
    const b = person({ birth: '1860' });
    const checks = checkSpouses(a, b);
    expect(checks.find((c) => c.check === 'married_before_12' && c.detail.includes('candidate'))?.verdict).toBe('impossible');
    expect(checks.find((c) => c.check === 'married_before_12' && c.detail.includes('target'))?.verdict).toBe('ok');
  });

  it('uses the marriage date of either side and is unknown without one', () => {
    expect(checkSpouses(person({ birth: '1860' }), person({ birth: '1862' })).every((c) => c.verdict === 'unknown')).toBe(true);
    expect(checkSpouses(person({ birth: '1860' }), person({ birth: '1862', marriages: ['1885'] })).map((c) => c.verdict)).toEqual(['ok', 'ok']);
  });
});
