// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import {
  EMPTY_USAGE,
  getLinkUsage,
  recordOpen,
  selectYourLinks,
  withOpen,
  getSavedRegion,
  saveRegion,
} from '@/lib/research/link-usage';
import { hostOf, isPrefilled, matchesQuery, contextSummary } from '@/lib/research/link-display';

beforeEach(() => localStorage.clear());

const mk = (key: string, custom = false) => ({ key, custom });

describe('link-usage (open counts)', () => {
  it('starts empty and tolerates corrupt storage', () => {
    expect(getLinkUsage()).toEqual(EMPTY_USAGE);
    localStorage.setItem('ancstra:research-link-usage', '{nope');
    expect(getLinkUsage()).toEqual(EMPTY_USAGE);
  });

  it('counts opens and persists', () => {
    recordOpen('a');
    recordOpen('a');
    recordOpen('b');
    const u = getLinkUsage();
    expect(u.stats.a.count).toBe(2);
    expect(u.stats.b.count).toBe(1);
  });

  it('never stores pins locally', () => {
    recordOpen('a');
    expect(localStorage.getItem('ancstra:research-link-usage')).not.toContain('pinned');
  });

  it('orders pinned (server order), then custom, then most-opened unpinned', () => {
    const avail = [mk('a'), mk('b'), mk('c'), mk('d'), mk('cust', true)];
    let u = withOpen(EMPTY_USAGE, 'b', 1);
    u = withOpen(u, 'b', 2);
    u = withOpen(u, 'c', 3);
    u = withOpen(u, 'd', 4);
    // d pinned first, custom next, then b (2 opens) before c (1); a never opened → absent
    expect(selectYourLinks(avail, ['d'], u)).toEqual(['d', 'cust', 'b', 'c']);
    expect(selectYourLinks(avail, ['c', 'a'], u)).toEqual(['c', 'a', 'cust', 'b', 'd']);
  });

  it('breaks count ties by most recent and caps frequent at 6', () => {
    const keys = ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8'];
    let u = EMPTY_USAGE;
    keys.forEach((k, i) => { u = withOpen(u, k, i + 1); });
    const out = selectYourLinks(keys.map((k) => mk(k)), [], u);
    expect(out).toHaveLength(6);
    expect(out[0]).toBe('k8');
  });

  it('ignores pinned keys that no longer exist', () => {
    expect(selectYourLinks([mk('a')], ['gone', 'a'], EMPTY_USAGE)).toEqual(['a']);
  });

  it('remembers the region', () => {
    expect(getSavedRegion()).toBe('all');
    saveRegion('pl');
    expect(getSavedRegion()).toBe('pl');
  });
});

describe('link-display', () => {
  const obd = { name: 'ОБД Мемориал', notes: 'WWII Soviet fallen', host: 'obd-memorial.ru', categoryLabel: 'Military' };
  it('search matches Cyrillic case-insensitively, plus host, notes, category', () => {
    expect(matchesQuery(obd, 'мемор')).toBe(true);
    expect(matchesQuery(obd, 'МЕМОР')).toBe(true);
    expect(matchesQuery(obd, 'obd-memorial')).toBe(true);
    expect(matchesQuery(obd, 'fallen')).toBe(true);
    expect(matchesQuery(obd, 'military')).toBe(true);
    expect(matchesQuery(obd, 'geneteka')).toBe(false);
    expect(matchesQuery(obd, '  ')).toBe(true);
  });

  it('Prefilled badge logic', () => {
    expect(isPrefilled('https://x.test/?q=1', 'https://x.test/', true)).toBe(true);
    expect(isPrefilled('https://x.test/', 'https://x.test/', true)).toBe(false); // home page only
    expect(isPrefilled('https://x.test/?q=1', 'https://x.test/', false)).toBe(false); // hub: no context
  });

  it('hostOf strips www and survives placeholders', () => {
    expect(hostOf('https://www.google.com/')).toBe('google.com');
    expect(hostOf('https://{given}.example.org/x')).toBe('x.example.org');
    expect(hostOf('nope')).toBe('');
  });

  it('contextSummary', () => {
    const years = (p: { birthYear: number | null }) => (p.birthYear ? `b. ${p.birthYear}` : '');
    expect(contextSummary({ given: 'Иван', surname: 'Иванов', birthYear: 1890, place: 'Минск' }, years)).toBe(
      'Иван Иванов · b. 1890 · Минск',
    );
    expect(contextSummary({ birthYear: 1890 }, years)).toBe('');
    expect(contextSummary(undefined, years)).toBe('');
  });
});
