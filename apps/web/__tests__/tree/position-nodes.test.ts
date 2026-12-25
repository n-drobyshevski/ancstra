import { describe, expect, it } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import {
  applyDagreLayout,
  mergeServerEdges,
  NODE_HEIGHT,
  NODE_WIDTH,
  positionNodes,
} from '@/components/tree/tree-utils';

const person = (id: string): Node => ({
  id,
  type: 'person',
  position: { x: 0, y: 0 },
  data: { id, givenName: id, surname: 'Test', sex: 'U' },
});
const parentChild = (parent: string, child: string): Edge => ({
  id: `pc-${parent}-${child}`,
  type: 'parentChild',
  source: parent,
  target: child,
  data: { familyId: 'f1' },
});
const at = (nodes: Node[]) => Object.fromEntries(nodes.map((n) => [n.id, n.position]));

describe('positionNodes', () => {
  const nodes = ['Parent', 'Kid1', 'Kid2'].map(person);
  const edges = [parentChild('Parent', 'Kid1'), parentChild('Parent', 'Kid2')];

  it('uses saved positions as they are when everyone has one', () => {
    const saved = { Parent: { x: 11, y: 900 }, Kid1: { x: -500, y: 3 }, Kid2: { x: -500, y: 3 } };
    expect(at(positionNodes(nodes, edges, saved))).toEqual(saved);
  });

  it('falls back to auto layout when nothing is saved', () => {
    expect(at(positionNodes(nodes, edges, {}))).toEqual(at(applyDagreLayout(nodes, edges)));
  });

  it('places a new person by their relative and moves nobody else', () => {
    const saved = { Parent: { x: 5000, y: 3000 }, Kid1: { x: 5000, y: 3200 } };
    const result = at(positionNodes(nodes, edges, saved));

    expect(result.Parent).toEqual(saved.Parent);
    expect(result.Kid1).toEqual(saved.Kid1);
    expect(result.Kid2.y).toBeGreaterThan(saved.Parent.y);
    expect(Math.abs(result.Kid2.x - saved.Parent.x)).toBeLessThan(3 * NODE_WIDTH);
    const overlapsKid1 =
      Math.abs(result.Kid2.x - saved.Kid1.x) < NODE_WIDTH &&
      Math.abs(result.Kid2.y - saved.Kid1.y) < NODE_HEIGHT;
    expect(overlapsKid1).toBe(false);
  });

  it('gives unconnected new people separate spots', () => {
    const people = ['Known', 'New1', 'New2'].map(person);
    const auto = at(applyDagreLayout(people, []));
    // The saved person sits exactly where auto layout would put New1.
    const result = at(positionNodes(people, [], { Known: auto.New1 }));

    expect(result.Known).toEqual(auto.New1);
    const spots = new Set(Object.values(result).map((p) => `${p.x},${p.y}`));
    expect(spots.size).toBe(3);
  });
});

describe('mergeServerEdges', () => {
  const kept = parentChild('Parent', 'Kid1');
  const deleted = parentChild('Parent', 'Kid2');
  const none = new Set<string>();

  it('hides a deleted edge the server still returns', () => {
    expect(mergeServerEdges([kept], [kept, deleted], new Set([deleted.id]))).toEqual([kept]);
  });

  it('drops an edge the server no longer has', () => {
    expect(mergeServerEdges([kept, deleted], [kept], none)).toEqual([kept]);
  });

  it('keeps a link that is still being created', () => {
    const linking: Edge = { ...deleted, id: 'pending-1', data: { familyId: '', pending: true } };
    expect(mergeServerEdges([kept, linking], [kept], none)).toEqual([kept, linking]);
  });
});
