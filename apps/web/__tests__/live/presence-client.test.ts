import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PresenceClient } from '@/lib/live/presence-client';
import type { OnlinePerson, Position } from '@/lib/live/protocol';
import { tabName } from '@/lib/live/tab';

const someone = (name: string, color: number, ...at: Position[]): OnlinePerson => ({ userId: name, name, avatarUrl: null, color, at });
let sent: Position[];
let release: (() => void) | null;
let presence: PresenceClient;

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  release = null;
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const { client, ...at } = JSON.parse(init.body as string);
    expect(client).toBe(tabName());
    sent.push(at);
    return new Response(null, { status: 204 });
  }));
  presence = new PresenceClient();
});
afterEach(() => {
  release?.();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const wait = (ms = 100) => vi.advanceTimersByTimeAsync(ms);

describe('telling others where this tab is', () => {
  it('says nothing until connected, and nothing at all when no one is open', async () => {
    presence.announce({ personId: 'p1' });
    await wait();
    expect(sent).toEqual([]);
    presence.opened();
    await wait();
    expect(sent).toEqual([{ personId: 'p1', field: null }]);

    const idle = new PresenceClient();
    idle.opened();
    await wait();
    expect(sent).toHaveLength(1);
  });

  it('sends only where the user stopped', async () => {
    presence.opened();
    for (const personId of ['p1', 'p2', null, 'p3']) presence.announce({ personId });
    presence.announce({ field: 'notes' });
    await wait();
    presence.announce({ field: null });
    presence.announce({ field: 'notes' });
    await wait();
    expect(sent).toEqual([{ personId: 'p3', field: 'notes' }]);
  });

  it('sends one at a time and ends with the latest', async () => {
    presence.opened();
    vi.mocked(fetch).mockImplementationOnce(async (_u, init) => {
      sent.push(JSON.parse(init!.body as string).personId);
      await new Promise<void>((r) => { release = r; });
      return new Response(null, { status: 204 });
    });
    presence.announce({ personId: 'p1' });
    await wait();
    presence.announce({ personId: 'p2' });
    await wait();
    presence.announce({ personId: 'p3' });
    await wait();
    expect(sent).toEqual(['p1']);
    release!();
    await wait();
    expect(sent).toEqual(['p1', { personId: 'p3', field: null }]);
  });

  it('repeats itself after a reconnect, since the server may have restarted', async () => {
    presence.opened();
    presence.announce({ personId: 'p1' });
    await wait();
    presence.opened();
    await wait();
    expect(sent).toEqual([{ personId: 'p1', field: null }, { personId: 'p1', field: null }]);
  });
});

describe('showing where others are', () => {
  it('sorts people by the person they have open', () => {
    presence.show([
      someone('Anna', 0, { personId: 'p1', field: null }, { personId: 'p1', field: 'notes' }),
      someone('Boris', 1, { personId: 'p1', field: null }, { personId: 'p2', field: 'birthDate' }),
      someone('Vera', 2),
    ]);
    expect(presence.everyone().map((p) => p.name)).toEqual(['Anna', 'Boris', 'Vera']);
    expect(presence.visitorsOf('p1')).toEqual([
      { userId: 'Anna', name: 'Anna', color: 0, fields: ['notes'] },
      { userId: 'Boris', name: 'Boris', color: 1, fields: [] },
    ]);
    expect(presence.visitorsOf('p3')).toBe(presence.visitorsOf('p4'));
  });

  it('keeps the same list for a card nothing changed on', () => {
    presence.show([someone('Anna', 0, { personId: 'p1', field: null })]);
    const before = presence.visitorsOf('p1');
    presence.show([someone('Anna', 0, { personId: 'p1', field: null }), someone('Boris', 1, { personId: 'p2', field: null })]);
    expect(presence.visitorsOf('p1')).toBe(before);
    presence.show([someone('Anna', 0, { personId: 'p1', field: 'notes' })]);
    expect(presence.visitorsOf('p1')).not.toBe(before);
    presence.closed();
    expect(presence.everyone()).toEqual([]);
    expect(presence.visitorsOf('p1')).toEqual([]);
  });
});
