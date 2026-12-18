import { describe, it, expect } from 'vitest';
import type { Node } from '@xyflow/react';
import { easeInOutCubic, tweenNodes } from '@/lib/tree/tween-positions';
import { extractPositions } from '@/components/tree/tree-utils';

const node = (id: string, x: number, y: number, type = 'person'): Node =>
  ({ id, type, position: { x, y }, data: { dimmed: true } }) as Node;

describe('tweenNodes', () => {
  const from = new Map([['a', { x: 0, y: 0 }]]);
  const to = new Map([['a', { x: 100, y: 50 }]]);

  it('moves a node part of the way and keeps its data', () => {
    const [a] = tweenNodes([node('a', 0, 0)], from, to, 0.5);
    expect(a.position).toEqual({ x: 50, y: 25 });
    expect(a.data).toEqual({ dimmed: true });
  });

  it('leaves nodes the layout does not place, such as drafts, where they are', () => {
    const draft = node('draft-1', 7, 9, 'draftPerson');
    const [, d] = tweenNodes([node('a', 0, 0), draft], from, to, 1);
    expect(d).toBe(draft);
  });

  it('eases from 0 to 1 through the middle', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.5)).toBe(0.5);
    expect(easeInOutCubic(1)).toBe(1);
  });
});

describe('extractPositions', () => {
  it('leaves out draft cards', () => {
    const out = extractPositions([
      node('p', 1, 2),
      node('draft-1', 3, 4, 'draftPerson'),
      node('draft-2', 5, 6, 'draftFactsheet'),
    ]);
    expect(out).toEqual({ p: { x: 1, y: 2 } });
  });
});
