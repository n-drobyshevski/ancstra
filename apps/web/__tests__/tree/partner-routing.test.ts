import { describe, expect, it } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import { routePartnerEdges } from '@/components/tree/tree-utils';

const card = (id: string, x: number, y = 0, extra: Partial<Node> = {}): Node =>
  ({ id, type: 'person', position: { x, y }, measured: { width: 240, height: 70 }, data: {}, ...extra });
const couple = (source: string, target: string): Edge =>
  ({ id: `partner-${source}-${target}`, type: 'partner', source, target, data: { familyId: 'f' } });
const route = (nodes: Node[], ...edges: Edge[]) =>
  routePartnerEdges(edges, nodes).map((e) => [e.source, e.target, e.data?.detourY]);

describe('routePartnerEdges', () => {
  it('draws neighbours with a straight line', () => {
    expect(route([card('A', 0), card('B', 320)], couple('A', 'B'))).toEqual([['A', 'B', undefined]]);
  });

  it('goes under the cards between the two', () => {
    const nodes = [card('A', 0), card('x', 320), card('y', 640, 10), card('B', 960)];
    expect(route(nodes, couple('A', 'B'))).toEqual([['A', 'B', 96]]);
  });

  it('ignores cards that are not in the way or not shown', () => {
    const nodes = [card('A', 0), card('below', 320, 190), card('hidden', 320, 0, { hidden: true }), card('B', 640)];
    expect(route(nodes, couple('A', 'B'))).toEqual([['A', 'B', undefined]]);
  });

  it('starts from the spouse on the left, whoever that is', () => {
    expect(route([card('A', 320), card('B', 0)], couple('A', 'B'))).toEqual([['B', 'A', undefined]]);
  });

  it('turns between the rows when one card is above the other', () => {
    expect(route([card('A', 0, 0), card('B', 40, 200)], couple('A', 'B'))).toEqual([['A', 'B', 135]]);
  });

  it('keeps two detours apart', () => {
    const nodes = [card('A', 0), card('C', 320), card('B', 640), card('D', 960)];
    expect(route(nodes, couple('A', 'B'), couple('C', 'D')).map((r) => r[2])).toEqual([86, 98]);
  });
});
