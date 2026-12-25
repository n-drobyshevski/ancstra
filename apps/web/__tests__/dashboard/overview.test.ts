import { describe, it, expect } from 'vitest';
import {
  isDayPreciseDate,
  upcomingMonthDays,
  toAnniversaries,
  percent,
  type AnniversaryCandidate,
} from '@/lib/dashboard/overview';

const person = (over: Partial<AnniversaryCandidate>): AnniversaryCandidate => ({
  personId: 'p', givenName: 'A', surname: 'B', sex: 'F', isLiving: false,
  eventType: 'birth', dateOriginal: '12 Mar 1890', dateSort: 18900312, ...over,
});

describe('isDayPreciseDate', () => {
  it('accepts dates with a day', () => {
    expect(isDayPreciseDate('12 Mar 1890')).toBe(true);
    expect(isDayPreciseDate('1 MAR 1890')).toBe(true);
    expect(isDayPreciseDate('1890-03-12')).toBe(true);
  });
  it('rejects year-only and month-year dates (stored as 1 Jan / the 1st)', () => {
    expect(isDayPreciseDate('1890')).toBe(false);
    expect(isDayPreciseDate('Mar 1890')).toBe(false);
    expect(isDayPreciseDate('ABT 1890')).toBe(false);
    expect(isDayPreciseDate(null)).toBe(false);
  });
});

describe('upcomingMonthDays', () => {
  it('wraps across the new year and carries the right year', () => {
    const w = upcomingMonthDays(new Date('2026-12-30T15:00:00Z'), 4);
    expect(w.map((x) => [x.monthDay, x.offset, x.year])).toEqual([
      [1230, 0, 2026], [1231, 1, 2026], [101, 2, 2027], [102, 3, 2027],
    ]);
  });
});

describe('toAnniversaries', () => {
  const window = upcomingMonthDays(new Date('2026-03-11T00:00:00Z'), 7);

  it('finds events in the window with years elapsed', () => {
    const [a] = toAnniversaries([person({})], window, 5);
    expect(a.offset).toBe(1);
    expect(a.years).toBe(136);
  });

  it('ignores year-only dates even though they sort as 1 Jan', () => {
    const jan = upcomingMonthDays(new Date('2026-01-01T00:00:00Z'), 3);
    expect(toAnniversaries([person({ dateOriginal: '1890', dateSort: 18900101 })], jan, 5)).toEqual([]);
  });

  it('counts years into the next calendar year when the window wraps', () => {
    const w = upcomingMonthDays(new Date('2026-12-30T00:00:00Z'), 5);
    const [a] = toAnniversaries([person({ dateOriginal: '2 Jan 2000', dateSort: 20000102 })], w, 5);
    expect(a.years).toBe(27);
  });

  it('skips events that have not happened yet', () => {
    expect(toAnniversaries([person({ dateOriginal: '12 Mar 2026', dateSort: 20260312 })], window, 5)).toEqual([]);
  });

  it('orders by closeness, then births before deaths, then oldest first', () => {
    const out = toAnniversaries([
      person({ personId: 'late', dateSort: 19500315, dateOriginal: '15 Mar 1950' }),
      person({ personId: 'death', eventType: 'death', dateSort: 19200312, dateOriginal: '12 Mar 1920' }),
      person({ personId: 'young', dateSort: 19800312, dateOriginal: '12 Mar 1980' }),
      person({ personId: 'old', dateSort: 18800312, dateOriginal: '12 Mar 1880' }),
    ], window, 10);
    expect(out.map((a) => a.personId)).toEqual(['old', 'young', 'death', 'late']);
  });

  it('respects the limit', () => {
    const many = Array.from({ length: 10 }, (_, i) => person({ personId: `p${i}` }));
    expect(toAnniversaries(many, window, 3)).toHaveLength(3);
  });
});

describe('percent', () => {
  it('rounds and survives an empty whole', () => {
    expect(percent(1, 3)).toBe(33);
    expect(percent(0, 0)).toBe(0);
  });
});
