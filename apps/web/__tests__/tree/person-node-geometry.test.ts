import { describe, it, expect } from 'vitest';
import { personNodeGeometry } from '../../components/tree/tree-utils';

// Measured in the browser from rendered person cards (8 px handles centred
// on each edge). If person-node's card size or handle size changes, these
// numbers must change with it or lines will start at the wrong points.
describe('personNodeGeometry', () => {
  it.each([
    ['compact', 120, 64],
    ['wide', 240, 70],
  ] as const)('%s cards declare their size and four handles', (style, width, height) => {
    const g = personNodeGeometry(style);
    expect(g.initialWidth).toBe(width);
    expect(g.initialHeight).toBe(height);
    expect(g.measured).toEqual({ width, height });
    const byPosition = Object.fromEntries(g.handles.map((h) => [h.position, h]));
    expect(byPosition.top).toMatchObject({ id: null, type: 'target', x: width / 2 - 4, y: -4 });
    expect(byPosition.bottom).toMatchObject({ id: null, type: 'source', x: width / 2 - 4, y: height - 4 });
    expect(byPosition.right).toMatchObject({ id: 'right', type: 'source', x: width - 4, y: height / 2 - 4 });
    expect(byPosition.left).toMatchObject({ id: 'left', type: 'target', x: -4, y: height / 2 - 4 });
  });
});
