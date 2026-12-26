import { describe, expect, it } from 'vitest';
import type { TreeData } from '@ancstra/shared';
import { applyDagreLayout, treeDataToFlow, unknownParentsNodes } from '@/components/tree/tree-utils';
import type { ProposedRelationshipForCanvas } from '@/lib/queries';
import { groupRuledOut, groupUnconfirmed, searchUnconfirmed } from '@/lib/tree/unconfirmed';

type P = [id: string, surname: string, birth?: string, unconfirmed?: boolean];
type F = [id: string, partners: string[], kids: string[]];
const tree = (people: P[], fams: F[]) => ({
  persons: people.map(([id, surname, birthDate = null, unconfirmed]) => ({
    id, givenName: id, surname, sex: 'U', isLiving: false, birthDate, deathDate: null, ...(unconfirmed ? { unconfirmed } : {}),
  })),
  families: fams.map(([id, [partner1Id = null, partner2Id = null]]) => ({
    id, partner1Id, partner2Id, relationshipType: 'unknown', validationStatus: 'confirmed',
  })),
  childLinks: fams.flatMap(([familyId, , kids]) => kids.map((personId) => ({ familyId, personId, validationStatus: 'confirmed' }))),
}) as unknown as TreeData;

const data = tree(
  [
    ['Ada', 'Holt'], ['Ben', 'Holt', '1880', true],
    ['Carl', 'Ross', '1850', true], ['Dora', 'Ross', '1875', true], ['Emil', 'Ross', '1872', true],
    ['Fred', 'Moss', '1900', true], ['Gwen', '', undefined, true],
  ],
  [['s', [], ['Ada', 'Ben']], ['r', ['Carl'], ['Dora', 'Emil']]],
);
const names = (list: { person: { id: string } }[]) => list.map((m) => m.person.id);

describe('groupUnconfirmed', () => {
  it('splits people by whether they are linked, and to whom', () => {
    const g = groupUnconfirmed(data);
    expect(names(g.linked)).toEqual(['Ben']);
    expect(names(g.linked[0]!.relatives.siblings.map((person) => ({ person })))).toEqual(['Ada']);
    expect(g.families).toHaveLength(1);
    expect(g.families[0]).toMatchObject({ surnames: ['Ross'], years: { from: 1850, to: 1875 } });
    expect(names(g.families[0]!.members)).toEqual(['Carl', 'Emil', 'Dora']);
    expect(names(g.singles)).toEqual(['Fred', 'Gwen']);
    expect(g.total).toBe(6);
  });

  it('is empty when everyone is confirmed', () => {
    expect(groupUnconfirmed(tree([['Ada', 'Holt']], []))).toMatchObject({ linked: [], families: [], singles: [], total: 0 });
  });

  it('keeps a whole family when the search finds one member', () => {
    const found = searchUnconfirmed(groupUnconfirmed(data), 'ross dora');
    expect(names(found.families[0]!.members)).toEqual(['Carl', 'Emil', 'Dora']);
    expect(found.total).toBe(3);
    expect(searchUnconfirmed(groupUnconfirmed(data), 'nobody').total).toBe(0);
  });
});

describe('suggested links', () => {
  const link = (id: string, person1Id: string, person2Id: string, relationshipType: ProposedRelationshipForCanvas['relationshipType']) =>
    ({ id, person1Id, person2Id, relationshipType, reason: `why ${id}` }) as ProposedRelationshipForCanvas;
  const shape = (g: ReturnType<typeof groupUnconfirmed>) =>
    g.suggested.map((s) => [s.to.id, s.links.map((l) => `${l.person.person.id} ${l.relation}`)]);

  it('are listed by the one the family knows better, whoever comes first in the proposal', () => {
    const g = groupUnconfirmed(data, [
      link('1', 'Fred', 'Ada', 'parent_child'), link('2', 'Ada', 'Gwen', 'parent_child'),
      link('3', 'Carl', 'Ben', 'sibling'), link('4', 'Fred', 'Gwen', 'partner'),
    ]);
    expect(shape(g)).toEqual([['Ada', ['Fred parent', 'Gwen child']], ['Ben', ['Carl sibling']], ['Fred', ['Gwen partner']]]);
    expect(g.suggested[0]!.links[0]!.reason).toBe('why 1');
    // Nobody is listed twice, except a family, which stays whole.
    expect(names(g.singles)).toEqual([]);
    expect(names(g.families[0]!.members)).toEqual(['Carl', 'Emil', 'Dora']);
    expect(g.total).toBe(6);
  });

  it('leave out what the tree has already, confirmed couples and people who are gone', () => {
    const g = groupUnconfirmed({ ...data, persons: [...data.persons, { ...data.persons[0]!, id: 'Hal' }] }, [
      link('1', 'Ada', 'Ben', 'sibling'), link('2', 'Ben', 'Ada', 'sibling'), link('3', 'Carl', 'Dora', 'parent_child'),
      link('4', 'Ada', 'Hal', 'partner'), link('5', 'Ada', 'nobody', 'partner'),
    ]);
    expect(g.suggested).toEqual([]);
  });

  it('are found by either name, and count people once', () => {
    const g = groupUnconfirmed(data, [link('1', 'Ada', 'Fred', 'partner'), link('2', 'Ada', 'Gwen', 'parent_child'), link('3', 'Ada', 'Carl', 'parent_child')]);
    expect(shape(searchUnconfirmed(g, 'fred'))).toEqual([['Ada', ['Fred partner']]]);
    expect(shape(searchUnconfirmed(g, 'ada'))[0]![1]).toHaveLength(3);
    expect(searchUnconfirmed(g, 'carl').total).toBe(3);
  });
});

describe('groupRuledOut', () => {
  it('puts people from one decision together', () => {
    const p = (id: string, ruledOutAt: string, reason: string | null) => ({ id, ruledOutAt, reason }) as never;
    const groups = groupRuledOut([p('a', '2', 'x'), p('b', '2', 'x'), p('c', '1', null)]);
    expect(groups.map((g) => [g.reason, g.people.map((q) => q.id)])).toEqual([['x', ['a', 'b']], [null, ['c']]]);
  });
});

describe('unlinked people in the layout', () => {
  const { nodes, edges } = treeDataToFlow(data);

  it('stand below everyone else, so hiding them leaves no gap', () => {
    const laid = applyDagreLayout(nodes, edges);
    const y = (id: string) => laid.find((n) => n.id === id)!.position.y;
    const lowest = Math.max(y('Ada'), y('Ben'));
    for (const id of ['Carl', 'Dora', 'Emil', 'Fred', 'Gwen']) expect(y(id)).toBeGreaterThan(lowest);
    // The family's own places don't depend on them.
    const only = treeDataToFlow(tree([['Ada', 'Holt'], ['Ben', 'Holt', '1880', true]], [['s', [], ['Ada', 'Ben']]]));
    for (const n of applyDagreLayout(only.nodes, only.edges)) {
      expect(laid.find((l) => l.id === n.id)!.position).toEqual(n.position);
    }
  });

  it('get no marker of unknown parents while hidden', () => {
    const lone = treeDataToFlow(tree([['Ada', 'Holt'], ['X', 'Ross', undefined, true], ['Y', 'Ross', undefined, true]], [['r', [], ['X', 'Y']]]));
    const laid = applyDagreLayout(lone.nodes, lone.edges);
    expect(unknownParentsNodes(laid, lone.edges)).toHaveLength(1);
    expect(unknownParentsNodes(laid.map((n) => ({ ...n, hidden: n.id !== 'Ada' })), lone.edges)).toHaveLength(0);
  });
});
