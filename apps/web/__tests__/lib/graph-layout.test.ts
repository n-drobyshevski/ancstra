import { expect, it } from 'vitest';
import { NODE_HEIGHT, NODE_WIDTH, layoutGraph, sidesFor, type GraphLink } from '@/components/research/factsheets/graph-layout';

const link = (from: string, to: string, relation: GraphLink['relation'] = 'parent_child'): GraphLink => ({ id: `${from}-${to}`, from, to, relation });

it('puts parents above children and couples and siblings level', () => {
  const at = layoutGraph(['son', 'dad', 'mum', 'aunt', 'wife'], [
    link('dad', 'son'), link('dad', 'mum', 'spouse'), link('son', 'aunt', 'sibling'), link('wife', 'son', 'spouse'),
  ]);
  const y = (id: string) => at.get(id)!.y;
  expect(y('dad')).toBeLessThan(y('son'));
  expect([y('mum'), y('aunt'), y('wife')]).toEqual([y('dad'), y('son'), y('son')]);
});

it('stands factsheets without links in rows below the linked ones', () => {
  const loose = ['c', 'd', 'e', 'f', 'g'];
  const at = layoutGraph(['a', ...loose, 'b'], [link('a', 'b')]);
  for (const id of loose) expect(at.get(id)!.y).toBeGreaterThanOrEqual(at.get('b')!.y + NODE_HEIGHT);
  expect(new Set(loose.map((id) => at.get(id)!.x)).size).toBe(3);
  expect(layoutGraph([], []).size).toBe(0);
});

it('never lays one card over another', () => {
  const at = [...layoutGraph(['a', 'b', 'c', 'd', 'e', 'f'], [link('a', 'b', 'spouse'), link('a', 'c')]).values()];
  at.forEach((p, i) => at.slice(i + 1).forEach((q) => {
    expect(Math.abs(p.x - q.x) >= NODE_WIDTH || Math.abs(p.y - q.y) >= NODE_HEIGHT).toBe(true);
  }));
});

it('joins cards on the sides that face each other', () => {
  expect(sidesFor({ x: 0, y: 0 }, { x: 0, y: 200 })).toEqual(['bottom', 'top']);
  expect(sidesFor({ x: 0, y: 200 }, { x: 0, y: 0 })).toEqual(['top', 'bottom']);
  expect(sidesFor({ x: 300, y: 10 }, { x: 0, y: 0 })).toEqual(['left', 'right']);
});
