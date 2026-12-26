import { describe, expect, it } from 'vitest';
import type { Node } from '@xyflow/react';
import { NODE_HEIGHT, arrangeUnlinked } from '@/components/tree/tree-utils';

const card = (id: string, x: number, y: number, unlinked = false): Node =>
  ({ id, type: 'person', position: { x, y }, data: { unlinked } });

describe('arrangeUnlinked', () => {
  // The family was moved by hand: auto layout would have put it at 0, 0.
  const shown = [card('ada', 1000, 500), card('ben', 1400, 900), card('q1', 5, 5, true), card('q2', 9, 9, true)];
  const laid = [card('ada', 0, 0), card('ben', 0, 200), card('q1', 0, 600, true), card('q2', 300, 600, true)];
  const result = arrangeUnlinked(laid, shown, 'wide');

  it('moves only people without a link to the family', () => {
    expect(result.map((n) => n.id)).toEqual(['q1', 'q2']);
  });

  it('puts them below the family as it stands, arranged as auto layout has them', () => {
    const [q1, q2] = result as [Node, Node];
    expect(q1.position.y).toBeGreaterThan(900 + NODE_HEIGHT);
    expect({ dx: q2.position.x - q1.position.x, dy: q2.position.y - q1.position.y }).toEqual({ dx: 300, dy: 0 });
  });
});
