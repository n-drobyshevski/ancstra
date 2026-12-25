// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useLayoutSaver } from '@/components/tree/use-layout-saver';
import { LAYOUT_SAVE_DELAY_MS } from '@/lib/tree/layout-save-queue';

type Reply = { status: number } | 'offline';
let replies: Reply[];
/** When set, requests wait here until the test lets them finish. */
let gate: Array<() => void> | null;
const sent: Array<{ url: string; body: Record<string, unknown>; keepalive?: boolean }> = [];

beforeEach(() => {
  vi.useFakeTimers();
  replies = [];
  gate = null;
  sent.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    sent.push({ url, body: JSON.parse(init.body as string), keepalive: init.keepalive });
    if (gate) await new Promise<void>((go) => gate!.push(go));
    const reply = replies.shift() ?? { status: 200 };
    if (reply === 'offline') throw new TypeError('Failed to fetch');
    return new Response('{}', { status: reply.status });
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(initial: { layoutId?: string | null; enabled?: boolean } = {}) {
  const onMovesFailed = vi.fn();
  const hook = renderHook(
    (p: { layoutId: string | null; enabled: boolean }) => useLayoutSaver({ ...p, onMovesFailed }),
    { initialProps: { layoutId: 'l1', enabled: true, ...initial } },
  );
  return { ...hook, onMovesFailed };
}
const wait = (ms = LAYOUT_SAVE_DELAY_MS) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('useLayoutSaver', () => {
  it('sends only the cards that moved, once for a series of drags', async () => {
    const { result } = setup();
    result.current.move({ a: { x: 1, y: 1 } });
    await wait(LAYOUT_SAVE_DELAY_MS - 1);
    result.current.move({ b: { x: 2, y: 2 } });
    result.current.move({ a: { x: 9, y: 9 } });
    expect(sent).toHaveLength(0);
    await wait();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ url: '/api/layouts/l1', keepalive: true });
    expect(sent[0].body).toEqual({ positions: { a: { x: 9, y: 9 }, b: { x: 2, y: 2 } } });
  });

  it('sends one request at a time, in order', async () => {
    const { result } = setup();
    gate = [];
    result.current.move({ a: { x: 1, y: 1 } });
    await wait();
    result.current.move({ a: { x: 2, y: 2 } });
    await wait();
    expect(sent).toHaveLength(1);
    gate[0]();
    await wait(0);
    expect(sent.map((s) => s.body)).toEqual([
      { positions: { a: { x: 1, y: 1 } } },
      { positions: { a: { x: 2, y: 2 } } },
    ]);
  });

  it('keeps moves that failed, reports it, and sends them with the next drag', async () => {
    const { result, onMovesFailed } = setup();
    replies = ['offline'];
    result.current.move({ a: { x: 1, y: 1 } });
    await wait();
    expect(onMovesFailed).toHaveBeenCalledOnce();
    result.current.move({ b: { x: 2, y: 2 } });
    await wait();
    expect(sent[1].body).toEqual({ positions: { a: { x: 1, y: 1 }, b: { x: 2, y: 2 } } });
  });

  it('does not bring back a failed move after the card was placed again', async () => {
    const { result } = setup();
    gate = [];
    replies = [{ status: 500 }];
    result.current.move({ a: { x: 1, y: 1 } });
    await wait();
    void result.current.save({ positions: { a: { x: 50, y: 50 } } });
    gate[0]();
    await wait(0);
    gate[1]();
    gate = null;
    await wait(0);
    result.current.move({ b: { x: 2, y: 2 } });
    await wait();
    expect(sent.map((s) => s.body)).toEqual([
      { positions: { a: { x: 1, y: 1 } } },
      { positions: { a: { x: 50, y: 50 } } },
      { positions: { b: { x: 2, y: 2 } } },
    ]);
  });

  it('does not retry a save the server refused', async () => {
    const { result, onMovesFailed } = setup();
    replies = [{ status: 404 }];
    result.current.move({ a: { x: 1, y: 1 } });
    await wait();
    expect(onMovesFailed).toHaveBeenCalledOnce();
    result.current.move({ b: { x: 2, y: 2 } });
    await wait();
    expect(sent[1].body).toEqual({ positions: { b: { x: 2, y: 2 } } });
  });

  it('a whole-layout save replaces waiting drags and says whether it worked', async () => {
    const { result } = setup();
    result.current.move({ a: { x: 1, y: 1 } });
    replies = [{ status: 200 }, { status: 500 }];
    await expect(result.current.save({ positions: { a: { x: 5, y: 5 } }, fan: null, nodeStyle: 'wide' })).resolves.toBe(true);
    await wait();
    expect(sent.map((s) => s.body)).toEqual([{ positions: { a: { x: 5, y: 5 } }, fan: null, nodeStyle: 'wide' }]);
    await expect(result.current.save({ nodeStyle: 'compact' })).resolves.toBe(false);
  });

  it('places new people without moving anyone', async () => {
    const { result } = setup();
    result.current.fill({ n: { x: 3, y: 3 } });
    await wait(0);
    expect(sent[0].body).toEqual({ mode: 'fill', positions: { n: { x: 3, y: 3 } } });
  });

  it('saves waiting drags to the layout they were made on', async () => {
    const { result, rerender } = setup();
    result.current.move({ a: { x: 1, y: 1 } });
    rerender({ layoutId: 'l2', enabled: true });
    result.current.move({ a: { x: 7, y: 7 } });
    await wait();
    expect(sent.map((s) => [s.url, s.body])).toEqual([
      ['/api/layouts/l1', { positions: { a: { x: 1, y: 1 } } }],
      ['/api/layouts/l2', { positions: { a: { x: 7, y: 7 } } }],
    ]);
  });

  it('sends everything at once when the page closes, even behind a slow request', async () => {
    const { result } = setup();
    gate = [];
    result.current.move({ a: { x: 1, y: 1 } });
    await wait();
    result.current.move({ b: { x: 2, y: 2 } });
    window.dispatchEvent(new Event('pagehide'));
    expect(sent.map((s) => s.body)).toEqual([
      { positions: { a: { x: 1, y: 1 } } },
      { positions: { b: { x: 2, y: 2 } } },
    ]);
  });

  it('sends a waiting drag as soon as the page starts to unload', () => {
    const { result } = setup();
    result.current.move({ a: { x: 1, y: 1 } });
    expect(sent).toHaveLength(0);
    window.dispatchEvent(new Event('beforeunload'));
    expect(sent.map((s) => s.body)).toEqual([{ positions: { a: { x: 1, y: 1 } } }]);
  });

  it('sends the last drag when the canvas goes away', () => {
    const { result, unmount } = setup();
    result.current.move({ a: { x: 1, y: 1 } });
    unmount();
    expect(sent).toHaveLength(1);
  });

  it('saves nothing for viewers, on phones, or without a layout', async () => {
    for (const props of [{ enabled: false }, { layoutId: null }]) {
      const { result } = setup(props);
      result.current.move({ a: { x: 1, y: 1 } });
      result.current.fill({ a: { x: 1, y: 1 } });
      await expect(result.current.save({ nodeStyle: 'wide' })).resolves.toBe(true);
      await wait();
    }
    expect(sent).toHaveLength(0);
  });

  it('tells when everything is sent, and which moves are not saved', async () => {
    const { result } = setup();
    const start = result.current.version();
    result.current.move({ a: { x: 1, y: 1 } });
    expect(result.current.version()).toBeGreaterThan(start);
    expect([...result.current.unsaved()]).toEqual(['a']);
    gate = [];
    const done = vi.fn();
    void result.current.settled().then(done);
    // It doesn't sit out the delay.
    expect(sent).toHaveLength(1);
    await wait(0);
    expect(done).not.toHaveBeenCalled();
    gate[0]();
    await wait(0);
    expect(done).toHaveBeenCalled();
    expect(result.current.unsaved().size).toBe(0);

    gate = null;
    replies = ['offline'];
    result.current.move({ b: { x: 1, y: 1 } });
    await act(() => result.current.settled());
    expect([...result.current.unsaved()]).toEqual(['b']);
  });
});
