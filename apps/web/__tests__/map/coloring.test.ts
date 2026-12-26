import { describe, it, expect } from 'vitest';
import type { MapData, MapEvent } from '@/lib/map/map-data';
import { branchLines, buildColoring, partShares, partsOf, shares } from '@/lib/map/coloring';
import { surnameKey } from '@/lib/map/surnames';
import { histogram } from '@/lib/map/histogram';

const event = (id: string, personIds: string[], type = 'birth', dateSort: number | null = 19000000): MapEvent =>
  ({ id, type, date: null, dateSort, placeKey: 'x', personIds, unconfirmed: false });

const parents: MapData['parents'] = {
  me: ['dad', 'mom'],
  sister: ['dad', 'mom'],
  kid: ['me', 'wife'],
  dad: ['granddad', 'grandma'],
  uncle: ['granddad', 'grandma'],
  cousin: ['uncle', 'aunt-by-marriage'],
  grandma: [null, 'great-grandma'],
};

describe('branches', () => {
  const { of, heads } = branchLines(parents, 'me');
  it('follows the four grandparents, and lets a parent without known parents stand for their side', () => {
    expect(heads).toEqual({ ff: 'granddad', fm: 'grandma', mf: 'mom', mm: null });
    expect(Object.fromEntries(of)).toEqual({
      me: 'self', kid: 'self',
      granddad: 'ff', dad: 'ff', sister: 'ff', uncle: 'ff', cousin: 'ff',
      grandma: 'fm', 'great-grandma': 'fm',
      mom: 'mf',
    });
  });
  it('ends when the tree holds a loop', () => {
    expect(branchLines({ a: ['b', null], b: ['a', null] }, 'a').of.size).toBe(2);
  });
});

describe('surnames', () => {
  it.each([['Ковалёв', 'Ковалева'], ['Дробинский', 'Дробинская'], ['Свентицкий', 'Свентицкая'], ['Kowalski', 'Kowalska'], ['Ivanov', 'Ivanova']])(
    'treats %s and %s as one', (man, woman) => expect(surnameKey(woman)).toBe(surnameKey(man)),
  );
  it('keeps different surnames apart', () => {
    expect(new Set(['Савич', 'Савицкий', 'Савин', 'Савка'].map(surnameKey)).size).toBe(4);
  });
});

describe('buildColoring', () => {
  const people: MapData['people'] = {
    me: { name: 'Me Орлов', surname: 'Орлов' }, dad: { name: 'Dad Орлов', surname: 'Орлов' },
    sister: { name: 'Sis Орлова', surname: 'Орлова' }, grandma: { name: 'G Лис', surname: 'Лис' },
    'aunt-by-marriage': { name: 'A Зима', surname: 'Зима' },
  };
  const events = [event('1', ['dad']), event('2', ['sister']), event('3', ['granddad', 'grandma'], 'marriage'), event('4', ['aunt-by-marriage'], 'death')];
  const data = { people, parents, events, surnameSets: {} };
  const none = { rootId: null, groups: [] };

  it('names lines by surname and leaves out the ones without events', () => {
    expect(buildColoring('branch', data, none)).toBeNull();
    const c = buildColoring('branch', data, { rootId: 'me', groups: [] })!;
    expect(c.categories.map((x) => [x.id, x.name, x.count])).toEqual([['ff', null, 3], ['fm', 'Лис', 1], ['rest', null, 1]]);
  });

  it('splits a couple between two lines and counts the event once', () => {
    const c = buildColoring('branch', data, { rootId: 'me', groups: [] })!;
    expect(shares(events, c)).toEqual([2.5, 0.5, 1]);
    expect(shares([events[2]!], c, ['fm'])).toEqual([0, 1, 0]);
  });

  it('doesn’t gray out half a wedding when one partner has no color', () => {
    const c = buildColoring('branch', data, { rootId: 'me', groups: [] })!;
    expect(c.of(event('w', ['dad', 'aunt-by-marriage'], 'marriage'))).toEqual(['ff']);
  });

  it('puts both forms of a surname together under the man’s form', () => {
    const c = buildColoring('surname', data, none)!;
    expect(c.categories.map((x) => [x.name, x.count])).toEqual([['Орлов', 2], ['Зима', 1], ['Лис', 1]]);
  });

  it('uses the colors people gave their groups; the first group wins', () => {
    const groups = [
      { id: 'g1', name: 'Town', color: 'moss' as const, memberIds: ['dad'] },
      { id: 'g2', name: 'All', color: 'rose' as const, memberIds: ['dad', 'sister'] },
    ];
    const c = buildColoring('group', data, { rootId: null, groups })!;
    expect(c.categories.map((x) => [x.name, x.token, x.count])).toEqual([['Town', '--group-moss', 1], ['All', '--group-rose', 1], [null, '--map-rest', 2]]);
  });

  it('colors event types without anyone’s help', () => {
    expect(buildColoring('events', data, none)!.categories.map((x) => [x.id, x.count])).toEqual([['birth', 2], ['marriage', 1], ['death', 1]]);
  });
});

describe('histogram', () => {
  it('uses round steps and puts every dated event in its bar', () => {
    const events = [event('a', ['x'], 'birth', 18710312), event('b', ['x'], 'birth', 18790000), event('c', ['x'], 'birth', 19380000), event('d', ['x'], 'birth', null)];
    const h = histogram(events, { min: 1871, max: 1938 });
    expect(h).toMatchObject({ size: 5, start: 1870, end: 1940 });
    expect(h.counts[0]).toBe(1);
    expect(h.counts[1]).toBe(1);
    expect(h.counts.at(-1)).toBe(1);
    expect(h.counts.reduce((a, b) => a + b, 0)).toBe(3);
  });
  it('manages with a single year', () => {
    expect(histogram([event('a', ['x'])], { min: 1900, max: 1900 })).toMatchObject({ size: 1, start: 1900, end: 1901, counts: [1] });
  });
});

describe('unconfirmed people', () => {
  const people: MapData['people'] = { a: { name: 'A Орлов', surname: 'Орлов' }, b: { name: 'B Лис', surname: 'Лис' } };
  const events = [event('1', ['a']), { ...event('2', ['a']), unconfirmed: true }, { ...event('3', ['a']), unconfirmed: true }, event('4', ['b'])];
  it('have a pale share of the same color', () => {
    const c = buildColoring('surname', { people, parents: {}, events, surnameSets: {} }, { rootId: null, groups: [] })!;
    expect(partsOf(c).map((p) => p.pale)).toEqual([false, true, false, true]);
    expect(partShares(events, c)).toEqual([1, 2, 1, 0]);
    expect(partShares(events, c, ['лис'])).toEqual([0, 0, 1, 0]);
  });
  it('have one without colors too', () => {
    expect(partsOf(null)).toHaveLength(2);
    expect(partShares(events, null)).toEqual([2, 2]);
  });
});
