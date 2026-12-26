import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MotionClient, type CanvasMotion } from '@/lib/live/motion-client';
import { LIVE_TICKET_HEADER, STILL, type Motion, type TabMotion } from '@/lib/live/protocol';

let sent: Motion[];
let answer: () => Promise<number>;
let motion: MotionClient;
let canvas: CanvasMotion;
beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  answer = async () => 204;
  canvas = { layoutId: 'l1', cursor: [0, 0], view: [0, 0, 100, 50] };
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(init.body as string));
    return new Response(null, { status: await answer() });
  }));
  motion = new MotionClient();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const wait = (ms = 100) => vi.advanceTimersByTimeAsync(ms);
const connect = (ticket = 't1') => { motion.opened({ ticket, you: 'me' }); motion.watchedBy(1); };
const point = (x: number) => { canvas = { ...canvas, cursor: [x, 0] }; motion.changed(); };
const tab = (n: number, userId: string, extra: Partial<Motion> = {}): TabMotion => ({ ...STILL, layoutId: 'l1', view: [n, 0, 10, 10], tab: n, userId, ...extra });

describe('telling the others', () => {
  it('sends nothing while alone, and the present state once someone comes', async () => {
    motion.open(() => canvas);
    motion.opened({ ticket: 't1', you: 'me' });
    point(1); await wait(); point(2); await wait();
    expect(sent).toEqual([]);
    motion.watchedBy(1);
    await wait();
    expect(sent.map((m) => m.cursor)).toEqual([[2, 0]]);
    expect(vi.mocked(fetch).mock.calls[0][1]!.headers).toMatchObject({ [LIVE_TICKET_HEADER]: 't1' });
  });

  it('sends about twelve times a second, one at a time, and ends with the latest', async () => {
    connect();
    motion.open(() => canvas);
    for (let x = 1; x <= 100; x += 1) { point(x); await wait(10); }
    expect(sent.length).toBeGreaterThanOrEqual(11);
    expect(sent.length).toBeLessThanOrEqual(14);
    await wait();
    expect(sent.at(-1)!.cursor).toEqual([100, 0]);

    let release!: (status: number) => void;
    answer = () => new Promise((r) => { release = r; });
    const before = sent.length;
    point(200); await wait(); point(201); await wait(); point(202); await wait(1_000);
    expect(sent.length).toBe(before + 1);
    answer = async () => 204;
    release(204);
    await wait();
    expect(sent.slice(before).map((m) => m.cursor![0])).toEqual([200, 202]);
    // Nothing new to say.
    motion.changed(); await wait();
    expect(sent.length).toBe(before + 2);
  });

  it('waits for a new ticket when the old one has expired, and retries after an error', async () => {
    connect('old');
    motion.open(() => canvas);
    answer = async () => 409;
    await wait(5_000);
    expect(sent.length).toBe(1);
    answer = async () => 503;
    motion.opened({ ticket: 'new', you: 'me' });
    await wait(1_100);
    answer = async () => 204;
    await wait(1_100);
    expect(vi.mocked(fetch).mock.calls.map(([, i]) => (i!.headers as Record<string, string>)[LIVE_TICKET_HEADER])).toEqual(['old', 'new', 'new', 'new'].slice(0, sent.length));
    expect(sent.length).toBeGreaterThanOrEqual(3);
  });

  it('reports a drop once, and leaves nothing behind when the canvas or page closes', async () => {
    connect();
    const close = motion.open(() => canvas);
    motion.dragging({ a: [1, 1] }, false); await wait();
    motion.dragging({ a: [2, 2] }, true); await wait();
    point(5); await wait();
    expect(sent.map((m) => m.drag)).toEqual([{ cards: { a: [1, 1] }, done: false }, { cards: { a: [2, 2] }, done: true }, null]);
    // A move with the arrow keys is no drag.
    motion.dragging({ a: [3, 3] }, true); await wait();
    expect(sent.length).toBe(3);
    motion.leave(); await wait();
    expect(sent.at(-1)).toEqual(STILL);
    // Back from the browser's page cache.
    point(6); await wait();
    expect(sent.at(-1)!.cursor).toEqual([6, 0]);
    close(); await wait();
    expect(sent.at(-1)).toEqual(STILL);
  });
});

describe('following', () => {
  it('shows what the other one sees on the same layout, from the tab they used last', () => {
    motion.show({ all: true, tabs: [tab(1, 'anna'), tab(2, 'anna'), tab(3, 'anna', { layoutId: null, view: null })] });
    expect(motion.viewOf('anna', 'l1')).toEqual([2, 0, 10, 10]);
    motion.show({ tabs: [tab(1, 'anna')] });
    expect(motion.viewOf('anna', 'l1')).toEqual([1, 0, 10, 10]);
    expect(motion.viewOf('anna', 'l2')).toBeNull();
    motion.show({ tabs: [], gone: [1, 2] });
    expect(motion.viewOf('anna', 'l1')).toBeNull();
  });

  it('goes to the front of a chain, and stops at a circle', () => {
    connect();
    motion.show({ tabs: [tab(1, 'anna'), tab(2, 'boris', { view: null, following: 'anna' }), tab(3, 'vera', { view: null, following: 'me' })] });
    expect(motion.viewOf('boris', 'l1')).toEqual([1, 0, 10, 10]);
    expect(motion.viewOf('vera', 'l1')).toBeNull();
    expect([motion.followsMe('vera'), motion.followsMe('boris')]).toEqual([true, false]);
    motion.show({ tabs: [tab(1, 'anna', { view: null, following: 'boris' })] });
    expect(motion.viewOf('boris', 'l1')).toBeNull();
  });

  it('says whom it follows instead of its own view, and stops when this user drags a card', async () => {
    connect();
    motion.open(() => canvas);
    motion.follow({ userId: 'anna', name: 'Anna', color: 0 }); await wait();
    expect(sent.at(-1)).toMatchObject({ following: 'anna', view: null });
    motion.dragging({ a: [1, 1] }, false); await wait();
    expect(motion.followed()).toBeNull();
    expect(sent.at(-1)).toMatchObject({ following: null, view: [0, 0, 100, 50] });
  });

  it('lists pointers per layout, as the same array until one comes or goes', () => {
    motion.show({ tabs: [tab(1, 'anna', { cursor: [1, 1] }), tab(2, 'boris'), tab(3, 'vera', { layoutId: 'l2', cursor: [1, 1] })] });
    const first = motion.cursorsOn('l1');
    expect(first).toEqual([1]);
    motion.show({ tabs: [tab(1, 'anna', { cursor: [9, 9] })] });
    expect(motion.cursorsOn('l1')).toBe(first);
    motion.closed();
    expect(motion.cursorsOn('l1')).toEqual([]);
  });
});
