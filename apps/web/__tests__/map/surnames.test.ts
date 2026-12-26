import { describe, it, expect } from 'vitest';
import { buildColoring } from '@/lib/map/coloring';
import type { MapEvent } from '@/lib/map/map-data';
import { likeness, listSpellings, withSet } from '@/lib/map/surnames';

const person = (surname: string) => ({ name: `X ${surname}`, surname });

describe('withSet', () => {
  it('joins, adds, and lets a spelling go', () => {
    const two = withSet({}, ['a', 'b'], 's1');
    expect(two).toEqual({ a: 's1', b: 's1' });
    expect(withSet(two, ['b', 'a', 'c'], 's2')).toEqual({ a: 's1', b: 's1', c: 's1' });
    expect(withSet({ a: 's1', b: 's1', c: 's1' }, ['a', 'c'], 's2')).toEqual({ a: 's1', c: 's1' });
    expect(withSet(two, ['a'], 's2')).toEqual({});
  });
  it('takes a spelling out of another set, and drops a set of one', () => {
    expect(withSet({ a: 's1', b: 's1' }, ['c', 'b'], 's2')).toEqual({ c: 's2', b: 's2' });
    expect(withSet({ a: 's1', b: 's1', d: 's1' }, ['c', 'b'], 's2')).toEqual({ a: 's1', d: 's1', c: 's2', b: 's2' });
  });
});

describe('listSpellings', () => {
  it('counts people, with a man’s and a woman’s form as one', () => {
    const people = { 1: person('Выдумова'), 2: person('Выдумов'), 3: person('Выдумова'), 4: person('Wydumow'), 5: person('') };
    expect(listSpellings(people, { выдумов: 's1', wydumow: 's1' })).toEqual([
      { key: 'выдумов', name: 'Выдумов', people: 3, setId: 's1' },
      { key: 'wydumow', name: 'Wydumow', people: 1, setId: 's1' },
    ]);
  });
});

describe('likeness', () => {
  it.each([['Выдумов', 'Wydumow'], ['Выдумов', 'Выдумко'], ['Шишкевич', 'Szyszkiewicz'], ['Шишкевич', 'Shishkevich'], ['Хмара', 'Chmara'], ['Галуха', 'Голухо'], ['Жук', 'Żuk']])(
    'finds %s and %s alike', (a, b) => expect(likeness(a, b)).toBeGreaterThan(0),
  );
  it.each([['Орлов', 'Лис'], ['Шишкевич', 'Хмара'], ['Выдумов', 'Небылов'], ['Жук', 'Зимин']])(
    'keeps %s and %s apart', (a, b) => expect(likeness(a, b)).toBe(0),
  );
});

describe('surname colors', () => {
  it('give joined spellings one color, named after the commonest', () => {
    const people = { 1: person('Выдумов'), 2: person('Выдумов'), 3: person('Wydumow'), 4: person('Лис') };
    const events = Object.keys(people).map((id): MapEvent => ({ id, type: 'birth', date: null, dateSort: null, placeKey: 'x', personIds: [id], unconfirmed: false }));
    const c = buildColoring('surname', { people, parents: {}, events, surnameSets: { выдумов: 's1', wydumow: 's1' } }, { rootId: null, groups: [] })!;
    expect(c.categories.map((x) => [x.id, x.name, x.count])).toEqual([['s1', 'Выдумов', 3], ['лис', 'Лис', 1]]);
  });
});
