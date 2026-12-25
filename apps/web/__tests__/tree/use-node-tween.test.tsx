// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Node } from '@xyflow/react';
import { useNodeTween } from '@/components/tree/use-node-tween';
import { TWEEN_DURATION_MS } from '@/lib/tree/tween-positions';

let nodes: Node[];
const at = (id: string) => nodes.find((n) => n.id === id)!.position.x;
const to = (positions: Record<string, number>) => new Map(Object.entries(positions).map(([id, x]) => [id, { x, y: 0 }]));
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
function setup() {
  const setNodes = (update: (n: Node[]) => Node[]) => { nodes = update(nodes); };
  return renderHook(() => useNodeTween(() => nodes, setNodes)).result.current;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  nodes = ['a', 'b'].map((id) => ({ id, position: { x: 0, y: 0 }, data: {} }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useNodeTween', () => {
  it('finishes the first move when a second one starts on the way', async () => {
    const moveNodesTo = setup();
    moveNodesTo(to({ a: 100 }), () => {});
    await wait(TWEEN_DURATION_MS / 2);
    expect(at('a')).toBeGreaterThan(0);
    expect(at('a')).toBeLessThan(100);
    moveNodesTo(to({ b: 50 }), () => {});
    await wait(TWEEN_DURATION_MS * 1.5);
    expect([at('a'), at('b')]).toEqual([100, 50]);
  });

  it('lets go of a card the user picks up, also after they drop it', async () => {
    const moveNodesTo = setup();
    moveNodesTo(to({ a: 100, b: 100 }), () => {});
    await wait(TWEEN_DURATION_MS / 4);
    nodes = nodes.map((n) => (n.id === 'a' ? { ...n, position: { x: -30, y: 0 }, dragging: true } : n));
    await wait(40);
    nodes = nodes.map((n) => (n.id === 'a' ? { ...n, dragging: false } : n));
    await wait(TWEEN_DURATION_MS * 1.5);
    expect([at('a'), at('b')]).toEqual([-30, 100]);
  });
});
