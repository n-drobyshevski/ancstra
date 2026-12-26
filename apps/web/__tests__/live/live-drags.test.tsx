// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import type { Node } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HeldCards } from '@/lib/live/held-cards';
import { MotionClient } from '@/lib/live/motion-client';
import { STILL, type Motion, type XY } from '@/lib/live/protocol';

const motion = new MotionClient();
vi.mock('@/components/tree/live-updates', () => ({ useMotion: () => motion }));
const { useLiveDrags } = await import('@/components/tree/use-live-drags');

let nodes: Node[];
let held: HeldCards;
const getNodes = () => nodes;
const getNode = (id: string) => nodes.find((n) => n.id === id);
const setNodes = (update: (n: Node[]) => Node[]) => { nodes = update(nodes); };
const setup = (props: { layoutId: string | null; saves: boolean } = { layoutId: 'l1', saves: true }) =>
  renderHook((p: typeof props) => useLiveDrags({ held, getNodes, getNode, setNodes, putBack: () => {}, ...p }), { initialProps: props });
const others = (cards: Record<string, XY>, extra: Partial<Motion> = {}) =>
  act(() => motion.show({ tabs: [{ ...STILL, layoutId: 'l1', tab: 1, userId: 'anna', drag: { cards, done: false }, ...extra }] }));
const at = (id: string) => getNode(id)!.position.x;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'setTimeout', 'clearTimeout'] });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  held = new HeldCards();
  nodes = ['a', 'b'].map((id) => ({ id, type: 'person', position: { x: 0, y: 0 }, data: {} }));
});
afterEach(() => { motion.closed(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('useLiveDrags', () => {
  it('moves a card with someone else’s hand, smoothly, and nothing else', async () => {
    setup();
    others({ a: [100, 0] });
    const other = nodes[1];
    await vi.advanceTimersByTimeAsync(50);
    expect(at('a')).toBeGreaterThan(5);
    expect(at('a')).toBeLessThan(95);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(at('a')).toBe(100);
    expect(nodes[1]).toBe(other);
  });

  it('ignores another layout, and lets go when this one is closed', async () => {
    const { rerender } = setup();
    others({ a: [100, 0] }, { layoutId: 'l2' });
    await vi.advanceTimersByTimeAsync(500);
    expect(at('a')).toBe(0);
    others({ a: [100, 0] });
    expect(held.has('a')).toBe(true);
    rerender({ layoutId: 'l2', saves: true });
    expect(held.has('a')).toBe(false);
  });

  it('this user’s own hand wins', async () => {
    const { result } = setup();
    others({ a: [100, 0] });
    nodes = nodes.map((n) => (n.id === 'a' ? { ...n, dragging: true, position: { x: -20, y: 0 } } : n));
    act(() => result.current({ a: { x: -20, y: 0 } }, false));
    others({ a: [120, 0] });
    await vi.advanceTimersByTimeAsync(500);
    expect(at('a')).toBe(-20);
  });

  it('shows others only drags that will be saved', () => {
    const dragging = vi.spyOn(motion, 'dragging');
    const viewer = setup({ layoutId: 'l1', saves: false });
    act(() => viewer.result.current({ a: { x: 1, y: 2 } }, false));
    expect(dragging).not.toHaveBeenCalled();
    viewer.unmount();
    const editor = setup();
    act(() => editor.result.current({ a: { x: 1, y: 2 } }, false));
    expect(dragging).toHaveBeenCalledWith({ a: [1, 2] }, false);
    dragging.mockRestore();
  });

  it('jumps instead of gliding for people who want less motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    setup();
    others({ a: [100, 0] });
    expect(at('a')).toBe(100);
  });
});
