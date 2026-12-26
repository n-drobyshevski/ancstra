// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeAllStreams, currentCursor, publish } from '@/lib/live/bus';
import { liveStream } from '@/lib/live/stream';

type Message = { id?: string; event: string; data: Record<string, unknown> };

/** `read` returns everything that has arrived so far, without waiting for more. */
function open(familyId: string, { client = 'tab-a', cursor = null as string | null, user = 'u1' } = {}) {
  const abort = new AbortController();
  const reader = liveStream({ familyId, user: { id: user, name: user.toUpperCase(), avatarUrl: null }, client, cursor, signal: abort.signal }).getReader();
  const decoder = new TextDecoder();
  let text = '';
  let ended = false;
  // Kept between calls, or a read still waiting would swallow the next message.
  let waiting: ReturnType<typeof reader.read> | null = null;
  const read = async (): Promise<Message[]> => {
    for (;;) {
      waiting ??= reader.read();
      const next = await Promise.race([waiting, new Promise<null>((r) => setImmediate(() => r(null)))]);
      if (!next) break;
      waiting = null;
      if (next.done) { ended = true; break; }
      text += decoder.decode(next.value);
    }
    const blocks = text.split('\n\n').filter((b) => b.includes('event:'));
    return blocks.map((b) => {
      const field = (name: string) => b.split('\n').find((l) => l.startsWith(`${name}: `))?.slice(name.length + 2);
      return { id: field('id'), event: field('event')!, data: JSON.parse(field('data')!) };
    });
  };
  return { read, abort, cancel: () => reader.cancel(), ended: () => ended };
}

afterEach(() => {
  closeAllStreams();
  vi.useRealTimers();
});

describe('live stream', () => {
  it('passes a family its own changes, and nobody else’s', async () => {
    const mine = open('fam-1');
    const other = open('fam-2');
    publish('fam-1', { kind: 'layout', id: 'l1' });
    const got = (await mine.read()).filter((m) => m.event === 'change');
    expect(got).toEqual([{ id: currentCursor('fam-1'), event: 'change', data: { kind: 'layout', id: 'l1' } }]);
    expect((await other.read()).filter((m) => m.event === 'change')).toEqual([]);
  });

  it('marks a change as own only for the tab that made it', async () => {
    const a = open('fam-3', { client: 'tab-a' });
    const b = open('fam-3', { client: 'tab-b' });
    const unnamed = open('fam-3', { client: undefined });
    publish('fam-3', { kind: 'tree' }, 'tab-a');
    publish('fam-3', { kind: 'groups' });
    const changes = async (s: typeof a) => (await s.read()).filter((m) => m.event === 'change').map((m) => m.data);
    expect(await changes(a)).toEqual([{ kind: 'tree', own: true }, { kind: 'groups' }]);
    expect(await changes(b)).toEqual([{ kind: 'tree' }, { kind: 'groups' }]);
    expect((await changes(unnamed)).length).toBe(2);
  });

  it('says whether changes were missed since the cursor', async () => {
    const before = currentCursor('fam-4');
    const hello = async (cursor: string | null) => (await open('fam-4', { cursor }).read())[0];
    expect((await hello(before)).data).toMatchObject({ missed: false, you: 'u1', ticket: expect.any(String) });
    publish('fam-4', { kind: 'tree' });
    const late = await hello(before);
    expect(late).toMatchObject({ id: currentCursor('fam-4'), event: 'hello', data: { missed: true } });
    expect((await hello(late.id!)).data).toMatchObject({ missed: false });
    // A cursor from before a server restart, or none at all.
    expect((await hello('otherrun.0')).data).toMatchObject({ missed: true });
    expect((await hello(null)).data).toMatchObject({ missed: true });
  });

  it('stops listening when the browser leaves', async () => {
    const left = open('fam-5');
    await left.cancel();
    const aborted = open('fam-5');
    aborted.abort.abort();
    publish('fam-5', { kind: 'tree' });
    expect((await aborted.read()).filter((m) => m.event === 'change')).toEqual([]);
    expect(aborted.ended()).toBe(true);
  });

  it('ends after a few minutes and on shutdown, so the browser reconnects', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
    const old = open('fam-6');
    vi.advanceTimersByTime(3 * 60_000);
    expect((await old.read()).some((m) => m.event === 'ping')).toBe(true);
    expect(old.ended()).toBe(false);
    vi.advanceTimersByTime(2 * 60_000);
    await old.read();
    expect(old.ended()).toBe(true);

    const running = open('fam-6');
    closeAllStreams();
    await running.read();
    expect(running.ended()).toBe(true);
  });

  it('gives up on a browser that stopped reading', async () => {
    const stuck = open('fam-7');
    for (let i = 0; i < 300; i += 1) publish('fam-7', { kind: 'tree' });
    const got = await stuck.read();
    expect(stuck.ended()).toBe(true);
    expect(got.length).toBeLessThan(150);
  });

  it('says who else is here at once and whenever that changes, but not the same twice', async () => {
    const people = (messages: Message[]) => messages.filter((m) => m.event === 'people').map((m) => (m.data as unknown as { name: string }[]).map((p) => p.name));
    const anna = open('fam-8', { user: 'anna', client: 'a' });
    expect(people(await anna.read())).toEqual([[]]);
    const boris = open('fam-8', { user: 'boris', client: 'b' });
    expect(people(await boris.read())).toEqual([['ANNA']]);
    expect(people(await anna.read())).toEqual([[], ['BORIS']]);
    open('fam-8', { user: 'boris', client: 'b2' });
    expect(people(await anna.read())).toEqual([[], ['BORIS']]);
  });
});
