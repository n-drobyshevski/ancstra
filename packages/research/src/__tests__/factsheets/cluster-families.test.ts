import { describe, it, expect } from 'vitest';
import { planClusterFamilies, type ClusterLink } from '../../factsheets/cluster-families';

const spouse = (a: string, b: string): ClusterLink => ({ fromFactsheetId: a, toFactsheetId: b, relationshipType: 'spouse' });
const parent = (p: string, c: string): ClusterLink => ({ fromFactsheetId: p, toFactsheetId: c, relationshipType: 'parent_child' });

/** The plan as sorted "a+b: child, child" lines; "-" stands for an unknown partner. */
const plan = (links: ClusterLink[]) =>
  planClusterFamilies(links)
    .map((f) => `${[f.partner1, f.partner2 ?? '-'].sort().join('+')}: ${[...f.children].sort().join(', ')}`)
    .sort();

/** The plan must be the same whichever link was made first. */
function expectPlan(links: ClusterLink[], expected: string[]) {
  expect(plan(links)).toEqual(expected);
  expect(plan([...links].reverse())).toEqual(expected);
  for (let i = 1; i < links.length; i++) expect(plan([...links.slice(i), ...links.slice(0, i)])).toEqual(expected);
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

  it('makes nothing of sibling and partner links, or of a factsheet linked to itself', () => {
    expect(planClusterFamilies([
      { fromFactsheetId: 'a', toFactsheetId: 'b', relationshipType: 'sibling' },
      { fromFactsheetId: 'a', toFactsheetId: 'c', relationshipType: 'partner' },
      spouse('a', 'a'),
      parent('a', 'a'),
    ])).toEqual([]);
  });
});
