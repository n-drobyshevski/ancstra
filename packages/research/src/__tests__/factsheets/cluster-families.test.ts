import { describe, it, expect } from 'vitest';
import { groupBlockers, planClusterFamilies, type FamilyLink, type TreeFamily } from '../../factsheets/cluster-families';

const spouse = (a: string, b: string): FamilyLink => ({ from: a, to: b, relationshipType: 'spouse' });
const parent = (p: string, c: string): FamilyLink => ({ from: p, to: c, relationshipType: 'parent_child' });
const sibling = (a: string, b: string): FamilyLink => ({ from: a, to: b, relationshipType: 'sibling' });
const family = (id: string, partner1: string | null, partner2: string | null, ...children: string[]): TreeFamily => ({ id, partner1, partner2, children });

/**
 * The plan as sorted "a+b: child, child" lines; "-" stands for an unknown
 * partner. A family in the tree starts with its id and "=", a partner joining
 * it has "!", and "<F1" follows a child who comes from family F1.
 */
const plan = (links: FamilyLink[], tree: TreeFamily[] = []) =>
  planClusterFamilies(links, tree)
    .map((f) => {
      const partners = [f.partner1 ?? '-', f.partner2 ?? '-'].map((p) => (p === f.joins ? `${p}!` : p)).sort().join('+');
      const kids = f.children.map((c) => (c.from && c.from !== f.id ? `${c.person}<${c.from}` : c.person)).sort().join(', ');
      return `${f.id ? `${f.id}=` : ''}${partners}: ${kids}`;
    })
    .sort();

/** The plan must be the same whichever link was made first. */
function expectPlan(links: FamilyLink[], expected: string[], tree: TreeFamily[] = []) {
  expect(plan(links, tree)).toEqual(expected);
  expect(plan([...links].reverse(), tree)).toEqual(expected);
  for (let i = 1; i < links.length; i++) expect(plan([...links.slice(i), ...links.slice(0, i)], tree)).toEqual(expected);
}

describe('planClusterFamilies', () => {
  it('puts the shared child of a married couple into one family, once', () => {
    expectPlan([spouse('dad', 'mum'), parent('dad', 'kid'), parent('mum', 'kid')], ['dad+mum: kid']);
  });

  it('keeps the children of two marriages apart', () => {
    expectPlan(
      [spouse('dad', 'anna'), spouse('dad', 'berta'), parent('dad', 'a'), parent('anna', 'a'), parent('dad', 'b'), parent('berta', 'b')],
      ['anna+dad: a', 'berta+dad: b'],
    );
  });

  it('gives parents who are not linked to each other one family', () => {
    expectPlan([parent('dad', 'kid'), parent('mum', 'kid')], ['dad+mum: kid']);
  });

  it('adds a child linked to one parent to that parent and their only spouse', () => {
    expectPlan([spouse('dad', 'mum'), parent('dad', 'kid')], ['dad+mum: kid']);
  });

  it('does not guess between two spouses', () => {
    expectPlan([spouse('dad', 'anna'), spouse('dad', 'berta'), parent('dad', 'kid')], ['-+dad: kid', 'anna+dad: ', 'berta+dad: ']);
  });

  it('does not guess when a spouse and the other parent of a sibling are different people', () => {
    expectPlan(
      [spouse('dad', 'anna'), parent('dad', 'a'), parent('berta', 'a'), parent('dad', 'kid')],
      ['-+dad: kid', 'anna+dad: ', 'berta+dad: a'],
    );
  });

  it('does not give a half-known child the other parent of its sibling', () => {
    expectPlan([parent('dad', 'a'), parent('mum', 'a'), parent('dad', 'kid')], ['-+dad: kid', 'dad+mum: a']);
  });

  it('keeps the children of a lone parent together', () => {
    expectPlan([parent('mum', 'a'), parent('mum', 'b')], ['-+mum: a, b']);
  });

  it('counts a couple linked in both directions once', () => {
    expectPlan([spouse('dad', 'mum'), spouse('mum', 'dad'), parent('mum', 'kid')], ['dad+mum: kid']);
  });

  it('handles three generations', () => {
    expectPlan(
      [spouse('gran', 'gramps'), parent('gran', 'mum'), parent('gramps', 'mum'), spouse('mum', 'dad'), parent('mum', 'kid'), parent('dad', 'kid')],
      ['dad+mum: kid', 'gramps+gran: mum'],
    );
  });

  it('makes nothing of a factsheet linked to itself', () => {
    expect(planClusterFamilies([spouse('a', 'a'), parent('a', 'a'), sibling('a', 'a')])).toEqual([]);
  });

  it('counts partners as a couple', () => {
    expectPlan([{ from: 'a', to: 'b', relationshipType: 'partner' }, spouse('b', 'a'), parent('a', 'kid')], ['a+b: kid']);
  });

  it('gives siblings with unknown parents one family', () => {
    expectPlan([sibling('a', 'b'), sibling('c', 'd'), sibling('b', 'c')], ['-+-: a, b, c, d']);
  });

  it('gives a sibling the parents of the others', () => {
    expectPlan([parent('dad', 'a'), parent('mum', 'a'), sibling('a', 'b'), sibling('b', 'c')], ['dad+mum: a, b, c']);
  });

  it('leaves half-siblings with their own parents and does not guess for a third', () => {
    expectPlan([parent('dad', 'a'), parent('max', 'b'), sibling('a', 'b')], ['-+dad: a', '-+max: b']);
    expectPlan([parent('dad', 'a'), parent('max', 'b'), sibling('a', 'c'), sibling('b', 'c')], ['-+dad: a', '-+max: b']);
  });
});

describe('planClusterFamilies with people already in the tree', () => {
  it('plans nothing that the tree already has', () => {
    expectPlan([spouse('dad', 'mum'), parent('dad', 'kid'), parent('mum', 'kid')], [], [family('F1', 'mum', 'dad', 'kid')]);
  });

  it('adds a new child to the family its parents have', () => {
    expectPlan([parent('dad', 'new'), parent('mum', 'new')], ['F1=dad+mum: new'], [family('F1', 'dad', 'mum', 'kid')]);
  });

  it('adds a new child to the right marriage of someone married twice', () => {
    expectPlan([parent('dad', 'new'), parent('berta', 'new')], ['F2=berta+dad: new'], [family('F1', 'dad', 'anna', 'a'), family('F2', 'dad', 'berta', 'b')]);
  });

  it('does not guess between two spouses in the tree', () => {
    expectPlan([parent('dad', 'new')], ['-+dad: new'], [family('F1', 'dad', 'anna'), family('F2', 'dad', 'berta')]);
  });

  it('keeps the children of a lone parent in the tree together', () => {
    expectPlan([parent('mum', 'new')], ['F1=-+mum: new'], [family('F1', null, 'mum', 'kid')]);
  });

  it('adds a new sibling to the family of the one in the tree', () => {
    expectPlan([sibling('a', 'new')], ['F1=dad+mum: new'], [family('F1', 'dad', 'mum', 'a')]);
    expectPlan([sibling('a', 'new')], ['F1=-+-: new'], [family('F1', null, null, 'a', 'b')]);
    expectPlan([sibling('a', 'b')], [], [family('F1', null, null, 'a', 'b')]);
  });

  it('creates a family for new parents of someone in the tree', () => {
    expectPlan([parent('dad', 'kid'), parent('mum', 'kid')], ['dad+mum: kid'], [family('F1', 'kid', 'wife', 'baby')]);
  });

  it('lets a second parent join the family when all its children gain that parent', () => {
    expectPlan([parent('dad', 'a'), parent('mum', 'a'), parent('mum', 'b')], ['F1=dad+mum!: a, b'], [family('F1', 'dad', null, 'a', 'b')]);
  });

  it('moves only the linked child, so siblings do not gain a parent', () => {
    expectPlan([parent('mum', 'a')], ['dad+mum: a<F1'], [family('F1', 'dad', null, 'a', 'b')]);
  });

  it('moves the child into the family the couple already has', () => {
    expectPlan([parent('mum', 'a')], ['F2=dad+mum: a<F1'], [family('F1', 'dad', null, 'a'), family('F2', 'dad', 'mum', 'b')]);
  });
});

describe('groupBlockers', () => {
  const blockers = (links: FamilyLink[], tree: TreeFamily[] = [], descent: Array<[string, string]> = []) => {
    const ids = new Set([...links.flatMap((l) => [l.from, l.to])]);
    return groupBlockers({ toCreate: [], links, tree, descent, titles: new Map([...ids].map((id) => [id, id])) });
  };

  it('has nothing against an ordinary family', () => {
    expect(blockers([spouse('dad', 'mum'), parent('dad', 'kid'), parent('mum', 'kid'), parent('gran', 'mum')])).toEqual([]);
    expect(blockers([parent('dad', 'kid'), parent('mum', 'kid')], [family('F1', 'dad', 'mum', 'kid')], [['dad', 'kid'], ['mum', 'kid']])).toEqual([]);
  });

  it('counts the parents someone has in the tree', () => {
    expect(blockers([parent('berta', 'kid')], [family('F1', 'dad', 'anna', 'kid')])).toEqual([
      '"kid" already has two parents in the tree, and the links add "berta". Remove the wrong links, or correct the parents in the tree first.',
    ]);
    expect(blockers([parent('anna', 'kid'), parent('berta', 'kid')], [family('F1', 'dad', null, 'kid')])).toEqual([
      '"kid" already has one parent in the tree, and the links add "anna", "berta". Remove the wrong links, or correct the parents in the tree first.',
    ]);
  });

  it('refuses links that make someone their own ancestor, and names only them', () => {
    const circle = 'The parent links between "a", "b" form a circle, so someone would be their own ancestor. Remove the wrong link.';
    expect(blockers([parent('a', 'b'), parent('b', 'a'), parent('gran', 'a'), parent('b', 'kid')])).toEqual([circle]);
    // a is b's grandparent in the tree
    expect(blockers([parent('b', 'a')], [], [['a', 'b']])).toEqual([circle]);
  });

  it('notices a circle that only a sibling link closes', () => {
    // b gets a's parent dad, and is dad's parent.
    expect(blockers([parent('dad', 'a'), sibling('a', 'b'), parent('b', 'dad')])).toEqual([
      expect.stringMatching(/"b".*"dad"|"dad".*"b"/),
    ]);
  });
});
