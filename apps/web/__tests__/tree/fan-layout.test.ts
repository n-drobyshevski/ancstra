import { describe, expect, it } from 'vitest';
import type { Node } from '@xyflow/react';
import { bendIntoFan, fanPolar, getFanEdgePath } from '@/lib/tree/fan-layout';
import { parseLayoutData, serializeLayoutData } from '@/components/tree/tree-utils';

const card = { width: 240, height: 70 };
const person = (id: string, x: number, y: number): Node => ({
  id,
  type: 'person',
  position: { x, y },
  data: {},
});
const centre = (n: Node) => ({ x: n.position.x + card.width / 2, y: n.position.y + card.height / 2 });

// Three generations in rows 190px apart, as the family layout puts them.
const rows = [
  person('gf', 400, 0), person('gm', 680, 0),
  person('f', 120, 190), person('m', 400, 190), person('u', 960, 190),
  person('me', 0, 380), person('sis', 280, 380), person('cousin', 1200, 380),
];

describe('bendIntoFan', () => {
  const { nodes, hub } = bendIntoFan(rows, card);
  const at = (id: string) => fanPolar(hub, centre(nodes.find((n) => n.id === id)!));

  it('puts each generation on a wider ring than the one before', () => {
    expect(at('gf').r).toBeCloseTo(at('gm').r);
    expect(at('f').r).toBeGreaterThan(at('gf').r);
    expect(at('me').r).toBeGreaterThan(at('f').r);
    expect(at('me').r).toBeCloseTo(at('cousin').r);
  });

  it('keeps the row order from left to right across half a turn', () => {
    expect(at('me').a).toBeCloseTo(-Math.PI / 2);
    expect(at('cousin').a).toBeCloseTo(Math.PI / 2);
    const order = ['f', 'm', 'u'].map((id) => at(id).a);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('keeps a card under the same angle as the card above it in the rows', () => {
    // m sits right under gf in the rows (same x).
    expect(at('m').a).toBeCloseTo(at('gf').a);
  });

  it('leaves no two cards overlapping', () => {
    const boxes = nodes.map((n) => n.position);
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i]!, b = boxes[j]!;
        const apart = Math.abs(a.x - b.x) >= card.width || Math.abs(a.y - b.y) >= card.height;
        expect(apart, `${nodes[i]!.id} / ${nodes[j]!.id}`).toBe(true);
      }
    }
  });

  it('leaves cards other than people where they are', () => {
    const draft: Node = { id: 'draft', type: 'draftPerson', position: { x: 5, y: 5 }, data: {} };
    const out = bendIntoFan([...rows, draft], card).nodes;
    expect(out.find((n) => n.id === 'draft')!.position).toEqual({ x: 5, y: 5 });
  });
});

describe('getFanEdgePath', () => {
  const hub = { cx: 0, cy: 0 };

  it('goes out, along the middle ring, then out to the child', () => {
    const d = getFanEdgePath(hub, { x: 0, y: 100 }, { x: 200, y: 0 });
    expect(d).toMatch(/^M 0,100 L 0,150 A 150,150 0 0 0 150,0 L 200,0$/);
  });

  it('draws a straight line to a child dragged inside the parents’ ring', () => {
    expect(getFanEdgePath(hub, { x: 0, y: 300 }, { x: 0, y: 100 })).toBe('M 0,300 L 0,100');
  });
});

describe('layout data', () => {
  it('keeps the fan hub when saved and read back', () => {
    const json = serializeLayoutData({ a: { x: 1, y: 2 } }, { cx: 10, cy: -20 });
    expect(parseLayoutData(json).fan).toEqual({ cx: 10, cy: -20 });
  });

  it('has no hub for rows or a malformed one', () => {
    expect(parseLayoutData(serializeLayoutData({ a: { x: 1, y: 2 } })).fan).toBeUndefined();
    expect(parseLayoutData('{"positions":{},"fan":{"cx":"x"}}').fan).toBeUndefined();
  });
});
