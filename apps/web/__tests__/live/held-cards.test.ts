import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HeldCards } from '@/lib/live/held-cards';
import { STILL, type TabMotion, type XY } from '@/lib/live/protocol';

const p = (x: number) => ({ x, y: 0 });
const hand = (tab: number, cards: Record<string, XY> | null, done = false): TabMotion =>
  ({ ...STILL, tab, userId: `u${tab}`, layoutId: 'l1', drag: cards && { cards, done } });
let held: HeldCards;
const putBack = vi.fn();
let mine: Set<string>;
const update = (...tabs: TabMotion[]) => held.update(tabs, (id) => (mine.has(id) || id === 'gone' ? undefined : p(0)), putBack);
const there = () => Object.fromEntries(held.step(1));

beforeEach(() => { vi.useFakeTimers(); held = new HeldCards(); putBack.mockClear(); mine = new Set(); });
afterEach(() => { vi.useRealTimers(); });

describe('HeldCards', () => {
  it('moves a card towards the other person’s hand, and exactly there in the end', () => {
    update(hand(1, { a: [100, 0], gone: [5, 5] }));
    expect(held.step(0.5).get('a')).toEqual(p(50));
    expect(held.step(0.5).get('a')).toEqual(p(75));
    for (let i = 0; i < 20; i += 1) held.step(0.5);
    expect(held.step(0.5).size).toBe(0);
    expect(held.ids()).toEqual(['a']);
  });

  it('puts a card back when the drop is never saved', () => {
    update(hand(1, { a: [100, 0] }));
    update(hand(1, { a: [120, 0] }, true));
    expect(there()).toEqual({ a: p(120) });
    vi.advanceTimersByTime(4_900);
    expect(putBack).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(putBack.mock.calls.map(([m]) => Object.fromEntries(m))).toEqual([{ a: p(0) }]);
    expect(held.ids()).toEqual([]);
  });

  it('does so sooner when the other person disappears in the middle', () => {
    update(hand(1, { a: [100, 0] }));
    update();
    vi.advanceTimersByTime(1_500);
    expect(putBack).toHaveBeenCalledTimes(1);
  });

  it('is done once the drop is saved', () => {
    update(hand(1, { a: [100, 0] }));
    // Someone else's save, of another card, changes nothing.
    held.saved({ a: p(0), b: p(1) }, { a: p(0), b: p(2) });
    update(hand(1, { a: [100, 0] }, true));
    held.step(1);
    held.saved({ a: p(0) }, { a: p(0) });
    expect(held.has('a')).toBe(true);
    held.saved({ a: p(0) }, { a: p(100) });
    expect(held.has('a')).toBe(false);
    vi.advanceTimersByTime(10_000);
    expect(putBack).not.toHaveBeenCalled();
  });

  it('finishes the glide first when the save arrives on the way', () => {
    update(hand(1, { a: [100, 0] }));
    update(hand(1, { a: [100, 0] }, true));
    held.step(0.5);
    held.saved({ a: p(0) }, { a: p(100) });
    expect(held.has('a')).toBe(true);
    expect(held.step(0.5).get('a')).toEqual(p(75));
    expect(held.step(1).get('a')).toEqual(p(100));
    expect(held.has('a')).toBe(false);
  });

  it('lets go at once when someone else has put the card elsewhere', () => {
    update(hand(1, { a: [100, 0] }));
    update(hand(1, { a: [100, 0] }, true));
    held.saved({ a: p(0) }, { a: p(500) });
    expect(held.has('a')).toBe(false);
  });

  it('when the save arrives before the drop, stays where it was saved', () => {
    update(hand(1, { a: [90, 0] }));
    held.saved({ a: p(0) }, { a: p(100) });
    update(hand(1, { a: [100, 0] }, true));
    vi.advanceTimersByTime(5_000);
    expect(Object.fromEntries(putBack.mock.calls[0][0])).toEqual({ a: p(100) });
  });

  it('ignores a drop it never saw being dragged: the saved layout covers it', () => {
    update(hand(1, { a: [100, 0] }, true));
    expect(held.ids()).toEqual([]);
  });

  it('leaves a card in this user’s own hand alone', () => {
    update(hand(1, { a: [100, 0] }));
    mine.add('a');
    held.release('a');
    update(hand(1, { a: [110, 0] }));
    expect(held.ids()).toEqual([]);
  });

  it('keeps a card with whoever took it first, then lets the next one have it', () => {
    update(hand(1, { a: [10, 0] }), hand(2, { a: [20, 0] }));
    expect(there()).toEqual({ a: p(10) });
    update(hand(1, { a: [10, 0] }, true), hand(2, { a: [25, 0] }));
    expect(there()).toEqual({ a: p(25) });
    vi.advanceTimersByTime(10_000);
    expect(putBack).not.toHaveBeenCalled();
    update(hand(1, null), hand(2, { a: [30, 0] }, true));
    vi.advanceTimersByTime(5_000);
    expect(Object.fromEntries(putBack.mock.calls[0][0])).toEqual({ a: p(0) });
  });
});
