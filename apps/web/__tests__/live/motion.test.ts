// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/live/motion/route';
import { closeAllStreams } from '@/lib/live/bus';
import { join, motionsExcept } from '@/lib/live/presence';
import { LIVE_TICKET_HEADER, MAX_DRAGGED_CARDS, STILL, type Motion, type MotionMessage, type XY } from '@/lib/live/protocol';
import { liveStream } from '@/lib/live/stream';

const user = (id: string) => ({ id, name: id.toUpperCase(), avatarUrl: null });
const deaf = () => ({ onPeople: vi.fn(), onMotion: vi.fn() });
const at = (x: number, extra: Partial<Motion> = {}): Motion => ({ ...STILL, layoutId: 'l1', cursor: [x, 0], ...extra });
const post = (ticket: string | null, body: unknown) => POST(new Request('http://test/api/live/motion', {
  method: 'POST', headers: ticket ? { [LIVE_TICKET_HEADER]: ticket } : {}, body: JSON.stringify(body),
}));

let family: string;
let run = 0;
beforeEach(() => { family = `motion-${(run += 1)}`; });
afterEach(() => { closeAllStreams(); vi.useRealTimers(); });

describe('POST /api/live/motion', () => {
  it('shows a tab’s motion to everyone else in the family, and not to its own user', async () => {
    const [anna, boris, boris2, stranger] = [deaf(), deaf(), deaf(), deaf()];
    join(family, user('anna'), 't', anna);
    const { ticket } = join(family, user('boris'), 't', boris);
    join(family, user('boris'), 't2', boris2);
    join(`${family}-other`, user('x'), 't', stranger);
    expect((await post(ticket, at(5))).status).toBe(204);
    expect(anna.onMotion.mock.calls).toEqual([[expect.any(Number), expect.objectContaining({ userId: 'boris', cursor: [5, 0] })]]);
    for (const l of [boris, boris2, stranger]) expect(l.onMotion).not.toHaveBeenCalled();
    // The tab's own name marks its writes as its own, so others must not learn it.
    expect(JSON.stringify(motionsExcept(family, 'anna'))).not.toContain('"t"');
  });

  it('works only while the stream that gave out the ticket is open', async () => {
    const { ticket, leave } = join(family, user('boris'), 't', deaf());
    expect((await post(null, at(1))).status).toBe(409);
    expect((await post('guess', at(1))).status).toBe(409);
    leave();
    expect((await post(ticket, at(1))).status).toBe(409);
  });

  it('refuses a body before reading it without a ticket, and a bad one with it', async () => {
    const request = new Request('http://test/api/live/motion', { method: 'POST', body: '{}' });
    expect((await POST(request)).status).toBe(409);
    expect(request.bodyUsed).toBe(false);
    const { ticket } = join(family, user('boris'), 't', deaf());
    const many = Object.fromEntries(Array.from({ length: MAX_DRAGGED_CARDS + 1 }, (_, i) => [`p${i}`, [0, 0] as XY]));
    for (const body of [null, {}, at(1, { cursor: [1] as never }), at(1, { cursor: ['1', 2] as never }), at(1, { view: [0, 0, -1, 5] }), at(1, { drag: { cards: many, done: false } })]) {
      expect((await post(ticket, body)).status).toBe(400);
    }
  });

  it('lets only people who can edit move cards on other screens', async () => {
    const anna = deaf();
    join(family, user('anna'), 't', anna);
    const drag = { cards: { p1: [1, 2] as XY }, done: false };
    await post(join(family, user('viewer'), 't', deaf(), false).ticket, at(1, { drag }));
    await post(join(family, user('editor'), 't', deaf(), true).ticket, at(1, { drag }));
    expect(anna.onMotion.mock.calls.map(([, m]) => [m.userId, m.drag])).toEqual([['viewer', null], ['editor', drag]]);
  });
});

describe('motion on the stream', () => {
  const open = (id: string) => {
    const reader = liveStream({ familyId: family, user: user(id), client: `tab-${id}`, cursor: null, signal: new AbortController().signal }).getReader();
    const next = async () => {
      const { done, value } = await reader.read();
      if (done) throw new Error('The stream has ended');
      return new TextDecoder().decode(value);
    };
    /** Reads until a message of this kind. */
    const until = async (event: string) => {
      for (;;) {
        const text = await next();
        if (text.includes(`event: ${event}\n`)) return JSON.parse(text.split('data: ')[1]) as MotionMessage & { ticket: string };
      }
    };
    return { reader, until };
  };

  it('starts with what everyone shows, and gives the browser its ticket', async () => {
    const boris = open('boris');
    const { ticket } = await boris.until('hello');
    await post(ticket, at(7));
    const anna = open('anna');
    expect(await anna.until('motion')).toEqual({ all: true, tabs: [expect.objectContaining({ userId: 'boris', cursor: [7, 0] })] });
  });

  it('skips to the latest for a browser that reads slowly, and still says who left', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const anna = open('anna');
    await anna.until('motion');
    const boris = join(family, user('boris'), 't', deaf());
    const vera = join(family, user('vera'), 't', deaf());
    // Nobody reads meanwhile.
    for (let x = 1; x <= 500; x += 1) await post(boris.ticket, at(x));
    await post(vera.ticket, at(9));
    const { tabs } = await anna.until('motion');
    expect(tabs.map((t) => [t.userId, t.cursor![0]])).toEqual([['boris', 500], ['vera', 9]]);
    const { tab } = tabs[0];
    boris.leave();
    vi.advanceTimersByTime(5_000);
    expect(await anna.until('motion')).toEqual({ tabs: [], gone: [tab] });
  });

  it('keeps a tab’s number and motion while it reconnects', async () => {
    const first = join(family, user('boris'), 't', deaf());
    await post(first.ticket, at(3));
    const [before] = motionsExcept(family, 'anna');
    first.leave();
    join(family, user('boris'), 't', deaf());
    expect(motionsExcept(family, 'anna')).toEqual([before]);
  });
});
