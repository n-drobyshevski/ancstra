import { describe, expect, it } from 'vitest';
import type { TreeData } from '@ancstra/shared';
import {
  applyDagreLayout,
  positionNodes,
  treeDataToFlow,
  UNKNOWN_PARENTS_WIDTH,
  unknownParentsId,
  unknownParentsNodes,
} from '@/components/tree/tree-utils';

type Fam = [id: string, partner1: string | null, partner2: string | null, kids: string[]];
function tree(people: string[], fams: Fam[]): TreeData {
  return {
    persons: people.map((id) => ({ id, givenName: id, surname: 'Test', sex: 'U', isLiving: false })),
    families: fams.map(([id, partner1Id, partner2Id]) => ({
      id, partner1Id, partner2Id, relationshipType: 'unknown', validationStatus: 'confirmed',
    })),
    childLinks: fams.flatMap(([familyId, , , kids]) =>
      kids.map((personId) => ({ familyId, personId, validationStatus: 'confirmed' as const }))),
  } as TreeData;
}
const siblingTargets = (data: TreeData) =>
  treeDataToFlow(data).edges.filter((e) => e.type === 'sibling').map((e) => e.target).sort();

describe('siblings with unknown parents', () => {
  it('connects them through one marker', () => {
    const { nodes, edges } = treeDataToFlow(tree(['A', 'B', 'C'], [['f', null, null, ['A', 'B', 'C']]]));
    expect(nodes.map((n) => n.id)).toEqual(['A', 'B', 'C']);
    expect(edges.map((e) => [e.type, e.source])).toEqual(Array(3).fill(['sibling', unknownParentsId('f')]));
  });

  it('does the same when the parents are not visible', () => {
    expect(siblingTargets(tree(['A', 'B'], [['f', 'deleted', null, ['A', 'B']]]))).toEqual(['A', 'B']);
  });

  it('draws nothing for a lone child or when a parent is known', () => {
    expect(siblingTargets(tree(['A'], [['f', null, null, ['A', 'deleted']]]))).toEqual([]);
    expect(siblingTargets(tree(['A', 'B', 'P'], [['f', 'P', null, ['A', 'B']]]))).toEqual([]);
  });

  it('lays them out side by side on one row, also when one married into a known family', () => {
    const { nodes, edges } = treeDataToFlow(tree(
      ['Granny', 'Son', 'A', 'B', 'C', 'Kid'],
      [['g', 'Granny', null, ['Son']], ['m', 'Son', 'B', ['Kid']], ['f', null, null, ['A', 'B', 'C']]],
    ));
    const laid = applyDagreLayout(nodes, edges);
    const row = ['A', 'B', 'C'].map((id) => laid.find((n) => n.id === id)!.position);
    expect(new Set(row.map((p) => p.y)).size).toBe(1);
    expect(laid).toHaveLength(6);
  });

  it('places a newly added sibling on the row of the others', () => {
    const { nodes, edges } = treeDataToFlow(tree(['A', 'B', 'New'], [['f', null, null, ['A', 'B', 'New']]]));
    const saved = { A: { x: 1000, y: 700 }, B: { x: 1400, y: 700 } };
    const placed = positionNodes(nodes, edges, saved).find((n) => n.id === 'New')!.position;
    expect(placed.y).toBe(700);
    expect([1000, 1400].every((x) => Math.abs(placed.x - x) >= 240)).toBe(true);
  });

  it('centres the marker above the group and follows it', () => {
    const { nodes, edges } = treeDataToFlow(tree(['A', 'B'], [['f', null, null, ['A', 'B']]]));
    const at = (b: { x: number; y: number }) =>
      unknownParentsNodes(nodes.map((n) => ({ ...n, position: n.id === 'A' ? { x: 0, y: 100 } : b })), edges)[0];
    const marker = at({ x: 400, y: 100 });
    expect(marker.position.x + UNKNOWN_PARENTS_WIDTH / 2).toBe(320); // cards are 240 wide
    expect(marker.position.y).toBeLessThan(100);
    expect(at({ x: 400, y: -300 }).position.y).toBeLessThan(-300);
  });

  it('sits between two cards and lists parentless siblings first when some have a parent', () => {
    const { nodes, edges } = treeDataToFlow(tree(['A', 'B', 'C', 'P'], [
      ['f', null, null, ['A', 'B', 'C']], ['p', 'P', null, ['A']],
    ]));
    const x = { A: 0, B: 300, C: 600, P: 0 } as Record<string, number>;
    const [marker] = unknownParentsNodes(nodes.map((n) => ({ ...n, position: { x: x[n.id], y: 100 } })), edges);
    expect(marker.data).toMatchObject({ siblingIds: ['B', 'C', 'A'], someParentsKnown: true });
    expect(marker.position.x + UNKNOWN_PARENTS_WIDTH / 2).toBe(270); // between A (120) and B (420)
  });

  it('has no marker when fewer than two of them are in view', () => {
    const { nodes, edges } = treeDataToFlow(tree(['A', 'B'], [['f', null, null, ['A', 'B']]]));
    expect(unknownParentsNodes(nodes.map((n) => ({ ...n, hidden: n.id === 'B' })), edges)).toEqual([]);
  });
});
