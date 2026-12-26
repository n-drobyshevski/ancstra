import { describe, expect, it } from 'vitest';
import type { TreeData } from '@ancstra/shared';
import { applyDagreLayout, treeDataToFlow, unknownParentsNodes } from '@/components/tree/tree-utils';
import { groupUnconfirmed, searchUnconfirmed } from '@/lib/tree/unconfirmed';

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
