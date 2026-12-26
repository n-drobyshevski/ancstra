// @vitest-environment jsdom
import { act, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Node } from '@xyflow/react';
import type { ReactNode } from 'react';
import { HeldCards } from '@/lib/live/held-cards';
import type { LiveEvents } from '@/lib/live/connection';
import { STILL, type OnlinePerson, type ReceivedChange } from '@/lib/live/protocol';

let enabled = true;
vi.mock('@/hooks/use-experimental-features', () => ({
  useExperimentalFeatures: () => ({ isEnabled: (key: string) => key === 'liveEditing' && enabled }),
}));
const connections: { say: (...changes: ReceivedChange[]) => void; people: (list: OnlinePerson[]) => void; stopped: boolean; cursor: string }[] = [];
vi.mock('@/lib/live/connection', () => ({
  LiveConnection: class {
    entry;
    constructor(cursor: string, { onChanges, onPeople, onOpen }: LiveEvents) {
      this.entry = { cursor, stopped: false, say: (...changes: ReceivedChange[]) => act(() => onChanges(changes)), people: (list: OnlinePerson[]) => act(() => { onOpen({ missed: false, you: 'me' }); onPeople(list); }) };
    }
    start() { connections.push(this.entry); }
    stop() { this.entry.stopped = true; }
  },
}));
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => router }));
const router = { refresh };
const reloadPhotos = vi.fn();
vi.mock('@/lib/trpc/client', () => ({ trpc: { useUtils: () => ({ photos: { invalidate: reloadPhotos } }) } }));

const { LiveUpdatesProvider, useLiveChanges } = await import('@/components/tree/live-updates');
const { layoutUpdate, useLiveLayout } = await import('@/components/tree/use-live-layout');
const { useLiveTree } = await import('@/components/tree/use-live-tree');
const { markCreatedHere } = await import('@/lib/live/tab');

const wrapper = ({ children }: { children: ReactNode }) => <LiveUpdatesProvider cursor="run.1">{children}</LiveUpdatesProvider>;
const live = () => connections.findLast((c) => !c.stopped)!;
const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
};
const person = (id: string, x: number, extra: Partial<Node> = {}): Node => ({ id, type: 'person', position: { x, y: 0 }, data: {}, ...extra });

beforeEach(() => { enabled = true; connections.length = 0; refresh.mockClear(); reloadPhotos.mockClear(); });
afterEach(() => { setHidden(false); vi.unstubAllGlobals(); });

describe('LiveUpdatesProvider', () => {
  it('connects only when the feature is on', () => {
    enabled = false;
    render(<LiveUpdatesProvider cursor="run.1">x</LiveUpdatesProvider>);
    expect(connections).toEqual([]);
  });

  it('holds changes for a hidden tab and passes them on once, together', () => {
    const heard: (readonly ReceivedChange[])[] = [];
    renderHook(() => useLiveChanges((c) => heard.push(c)), { wrapper });
    expect(live().cursor).toBe('run.1');
    setHidden(true);
    live().say({ kind: 'tree' });
    live().say({ kind: 'tree' }, { kind: 'groups' });
    expect(heard).toEqual([]);
    setHidden(false);
    expect(heard).toEqual([[{ kind: 'tree' }, { kind: 'groups' }]]);
  });
});

describe('useLiveTree', () => {
  it('loads photos again when they, or the people, change', () => {
    renderHook(() => useLiveTree(), { wrapper });
    live().say({ kind: 'layouts' });
    expect(reloadPhotos).not.toHaveBeenCalled();
    live().say({ kind: 'photos' });
    expect(reloadPhotos).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
    live().say({ kind: 'tree' });
    expect(reloadPhotos).toHaveBeenCalledTimes(2);
  });

  it('loads the tree for other people’s changes, not for this tab’s own', () => {
    const { result } = renderHook(() => useLiveTree(), { wrapper });
    live().say({ kind: 'tree', own: true });
    live().say({ kind: 'layout', id: 'l1' });
    expect(refresh).not.toHaveBeenCalled();
    expect(result.current()).toBe(false);
    live().say({ kind: 'tree' });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(result.current()).toBe(true);
    expect(result.current()).toBe(false);
  });
});

describe('layoutUpdate', () => {
  const before = { positions: { a: { x: 0, y: 0 }, b: { x: 10, y: 0 } } };
  const now = { positions: { a: { x: 5, y: 0 }, b: { x: 10, y: 0 }, gone: { x: 1, y: 1 } } };
  const none = new Set<string>();

  it('shows someone who saves exactly what is saved', () => {
    const u = layoutUpdate({ nodes: [person('a', 0), person('b', 99), person('new', 3)], before, now, saves: true, unsaved: none });
    expect(Object.fromEntries(u.positions)).toEqual({ a: { x: 5, y: 0 }, b: { x: 10, y: 0 } });
  });

  it('leaves the cards a viewer moved for themselves, unless they moved for everyone', () => {
    const u = layoutUpdate({ nodes: [person('a', 77), person('b', 99)], before, now, saves: false, unsaved: none });
    expect([...u.positions.keys()]).toEqual(['a']);
    expect('fan' in u).toBe(false);
  });

  it('never moves a card that is being dragged or whose move is not saved yet', () => {
    const u = layoutUpdate({ nodes: [person('a', 1, { dragging: true }), person('b', 1)], before, now, saves: true, unsaved: new Set(['b']) });
    expect(u.positions.size).toBe(0);
  });

  it('takes the fan and card size along', () => {
    const fan = { cx: 1, cy: 2 };
    expect(layoutUpdate({ nodes: [], before, now: { ...now, fan, nodeStyle: 'compact' }, saves: false, unsaved: none }))
      .toMatchObject({ fan, nodeStyle: 'compact' });
    expect(layoutUpdate({ nodes: [], before: { ...before, fan }, now, saves: false, unsaved: none }).fan).toBeNull();
  });

  it('always says which cards have a colour, so one that was taken off goes too', () => {
    expect(layoutUpdate({ nodes: [], before, now: { ...now, colors: { a: 'moss' } }, saves: false, unsaved: none }).colors).toEqual({ a: 'moss' });
    expect(layoutUpdate({ nodes: [], before: { ...before, colors: { a: 'moss' } }, now, saves: true, unsaved: none }).colors).toEqual({});
  });
});

describe('useLiveLayout', () => {
  const stored = (positions: object) => new Response(JSON.stringify({ layoutData: JSON.stringify({ positions }) }));
  function setup({ fetch, version = () => 0, settled = () => Promise.resolve(), enabled: arranges = true }: {
    fetch: () => Promise<Response>; version?: () => number; settled?: () => Promise<void>; enabled?: boolean;
  }) {
    const fetchMock = vi.fn(fetch);
    vi.stubGlobal('fetch', fetchMock);
    const onUpdate = vi.fn();
    const onDeleted = vi.fn();
    const saver = { version, settled, unsaved: () => new Set<string>(), move: vi.fn(), fill: vi.fn(), save: vi.fn(), saveColors: vi.fn(), flush: vi.fn() };
    const held = new HeldCards();
    const nodes = [person('a', 0)];
    const getNodes = () => nodes;
    const hook = renderHook(() => useLiveLayout({
      layoutId: 'l1', initial: JSON.stringify({ positions: { a: { x: 0, y: 0 } } }), enabled: arranges, saves: arranges, saver, held, getNodes, onUpdate, onDeleted,
    }), { wrapper });
    return { ...hook, fetchMock, onUpdate, onDeleted, nodes, held };
  }
  const settle = () => act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); });

  it('loads the open layout when someone else changes it', async () => {
    const t = setup({ fetch: async () => stored({ a: { x: 9, y: 0 } }) });
    live().say({ kind: 'layout', id: 'other' });
    live().say({ kind: 'layout', id: 'l1', own: true });
    await settle();
    expect(t.fetchMock).not.toHaveBeenCalled();
    live().say({ kind: 'layout', id: 'l1' });
    await settle();
    expect(Object.fromEntries(t.onUpdate.mock.calls[0][0].positions)).toEqual({ a: { x: 9, y: 0 } });
  });

  it('gives a phone the colours only', async () => {
    const layoutData = JSON.stringify({ positions: { a: { x: 9, y: 0 } }, fan: { cx: 1, cy: 1 }, nodeStyle: 'wide', colors: { a: 'rose' } });
    const t = setup({ enabled: false, fetch: async () => new Response(JSON.stringify({ layoutData })) });
    live().say({ kind: 'layout', id: 'l1' });
    await settle();
    expect(t.onUpdate.mock.calls).toEqual([[{ positions: new Map(), colors: { a: 'rose' } }]]);
    expect(t.result.current.settledPositions([]).size).toBe(0);
  });

  it('a new card gets its saved place even when that arrives before the card is on the canvas', async () => {
    const t = setup({ fetch: async () => stored({ a: { x: 0, y: 0 }, kid: { x: 50, y: 0 } }) });
    // Placed here for now, but React has not put it on the canvas yet.
    expect(t.result.current.placesToSave({ kid: { x: 7, y: 0 } })).toEqual({});
    live().say({ kind: 'layout', id: 'l1' });
    await settle();
    t.onUpdate.mockClear();
    t.nodes.push(person('kid', 7));
    act(() => t.result.current.arrived(t.nodes));
    expect(t.onUpdate.mock.calls.map(([u]) => Object.fromEntries(u.positions))).toEqual([{ kid: { x: 50, y: 0 } }]);
    act(() => t.result.current.arrived(t.nodes));
    expect(t.onUpdate).toHaveBeenCalledTimes(1);
  });

  it('asks again when the user moved something while the answer was on its way', async () => {
    let version = 0;
    let calls = 0;
    const t = setup({
      version: () => version,
      fetch: async () => {
        calls += 1;
        if (calls === 1) version += 1;
        return stored({ a: { x: calls, y: 0 } });
      },
    });
    live().say({ kind: 'layout', id: 'l1' });
    await settle();
    expect(calls).toBe(2);
    expect(t.onUpdate).toHaveBeenCalledTimes(1);
    expect(Object.fromEntries(t.onUpdate.mock.calls[0][0].positions)).toEqual({ a: { x: 2, y: 0 } });
  });

  it('answers a burst of changes with one more load, not one each', async () => {
    let answer!: (r: Response) => void;
    const t = setup({ fetch: () => new Promise((r) => { answer = r; }) });
    for (let i = 0; i < 5; i += 1) live().say({ kind: 'layout', id: 'l1' });
    await settle();
    expect(t.fetchMock).toHaveBeenCalledTimes(1);
    live().say({ kind: 'layout', id: 'l1' });
    answer(stored({}));
    await settle();
    expect(t.fetchMock).toHaveBeenCalledTimes(2);
    answer(stored({}));
    await settle();
    expect(t.fetchMock).toHaveBeenCalledTimes(2);
  });

  it('leaves a card in someone’s hand alone, and takes over once their drop is saved', async () => {
    let positions: object = { a: { x: 0, y: 0 }, b: { x: 3, y: 0 } };
    const t = setup({ fetch: async () => stored(positions) });
    t.nodes[0] = person('a', 40);
    t.nodes.push(person('b', 0));
    const hand = (done: boolean) => t.held.update(
      [{ ...STILL, tab: 1, userId: 'x', layoutId: 'l1', drag: { cards: { a: [40, 0] }, done } }],
      () => ({ x: 0, y: 0 }), vi.fn(),
    );
    hand(false);
    live().say({ kind: 'layout', id: 'l1' });
    await settle();
    expect(Object.fromEntries(t.onUpdate.mock.lastCall![0].positions)).toEqual({ b: { x: 3, y: 0 } });
    // Dropped, but not saved yet: still not pulled back.
    hand(true);
    live().say({ kind: 'layout', id: 'l1' });
    await settle();
    expect(t.onUpdate.mock.lastCall![0].positions.has('a')).toBe(false);
    positions = { a: { x: 41, y: 0 }, b: { x: 3, y: 0 } };
    live().say({ kind: 'layout', id: 'l1' });
    await settle();
    expect(t.onUpdate.mock.lastCall![0].positions.get('a')).toEqual({ x: 41, y: 0 });
    expect(t.held.has('a')).toBe(false);
  });

  it('reports a deleted layout', async () => {
    const t = setup({ fetch: async () => new Response('{}', { status: 404 }) });
    live().say({ kind: 'layout' });
    await settle();
    expect(t.onDeleted).toHaveBeenCalledTimes(1);
    expect(t.onUpdate).not.toHaveBeenCalled();
  });

  it('saves the place of people created in this tab, and places others again until theirs is known', async () => {
    markCreatedHere('mine');
    const t = setup({ fetch: async () => stored({ theirs: { x: 7, y: 7 } }) });
    const placed = { mine: { x: 1, y: 1 }, theirs: { x: 2, y: 2 } };
    expect(t.result.current.placesToSave(placed)).toEqual({ mine: { x: 1, y: 1 } });
    const canvas = [person('a', 0), person('mine', 1), person('theirs', 2)];
    expect([...t.result.current.settledPositions(canvas).keys()].sort()).toEqual(['a', 'mine']);
    // Their saved place arrives.
    live().say({ kind: 'layout', id: 'l1' });
    await settle();
    expect(t.result.current.settledPositions([person('a', 0)]).get('theirs')).toEqual({ x: 7, y: 7 });
  });

  it('without the feature, saves every new place as before', () => {
    enabled = false;
    const t = setup({ fetch: async () => stored({}) });
    expect(t.result.current.placesToSave({ theirs: { x: 2, y: 2 } })).toEqual({ theirs: { x: 2, y: 2 } });
  });
});
