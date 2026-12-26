import { describe, expect, it } from 'vitest';
import { relatedSets, unlinkedUnconfirmed, type RelatedTree } from './unconfirmed';

const person = (id: string, unconfirmed = false) => ({ id, unconfirmed });
const family = (id: string, partner1Id: string | null, partner2Id: string | null = null) => ({ id, partner1Id, partner2Id });
const child = (familyId: string, personId: string) => ({ familyId, personId });
const hidden = (tree: RelatedTree) => [...unlinkedUnconfirmed(tree)].sort();

describe('relatedSets', () => {
  it('joins partners, parents and children, and keeps strangers apart', () => {
    const sets = relatedSets({
      persons: ['a', 'b', 'kid', 'x', 'y', 'alone'].map((id) => person(id)),
      families: [family('f1', 'a', 'b'), family('f2', 'x', 'y')],
      childLinks: [child('f1', 'kid')],
    });
    expect(sets.map((s) => s.sort().join())).toEqual(['a,b,kid', 'x,y', 'alone']);
  });

  it('joins siblings whose parents are unknown, and ignores links to deleted people and families', () => {
    const sets = relatedSets({
      persons: ['s1', 's2', 'p', 'q'].map((id) => person(id)),
      families: [family('f1', null), family('f2', 'gone', 'p')],
      childLinks: [child('f1', 's1'), child('f1', 's2'), child('deleted-family', 'p'), child('deleted-family', 'q')],
    });
    expect(sets.map((s) => s.sort().join())).toEqual(['s1,s2', 'p', 'q']);
  });

  it('follows a chain of several thousand generations', () => {
    const n = 5000;
    const persons = Array.from({ length: n }, (_, i) => person(`p${i}`));
    const families = Array.from({ length: n - 1 }, (_, i) => family(`f${i}`, `p${i}`));
    const childLinks = Array.from({ length: n - 1 }, (_, i) => child(`f${i}`, `p${i + 1}`));
    expect(relatedSets({ persons, families, childLinks })).toHaveLength(1);
  });
});

describe('unlinkedUnconfirmed', () => {
  it('keeps an unconfirmed person whom any chain of relatives links to someone confirmed', () => {
    const tree = {
      persons: [person('known'), person('brother', true), person('his-wife', true), person('her-father', true), person('stranger', true)],
      families: [family('f1', null), family('f2', 'brother', 'his-wife'), family('f3', 'her-father')],
      childLinks: [child('f1', 'known'), child('f1', 'brother'), child('f3', 'his-wife')],
    };
    expect(hidden(tree)).toEqual(['stranger']);
  });

  it('hides a whole separate family, and never a confirmed person who stands alone', () => {
    const tree = {
      persons: [person('known'), person('alone'), person('x', true), person('y', true), person('kid', true)],
      families: [family('f1', 'x', 'y')],
      childLinks: [child('f1', 'kid')],
    };
    expect(hidden(tree)).toEqual(['kid', 'x', 'y']);
  });

  it('hides nobody when nobody is confirmed, so a tree never opens empty', () => {
    expect(hidden({ persons: [person('x', true), person('y', true)], families: [], childLinks: [] })).toEqual([]);
    expect(hidden({ persons: [], families: [], childLinks: [] })).toEqual([]);
  });
});
