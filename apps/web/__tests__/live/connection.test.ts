// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveConnection } from '@/lib/live/connection';
import { EVERYTHING, type ReceivedChange } from '@/lib/live/protocol';

class FakeEventSource extends EventTarget {
  static readonly CLOSED = 2;
  static all: FakeEventSource[] = [];
  readyState = 1;
  constructor(readonly url: string) {
    super();
    FakeEventSource.all.push(this);
  }
  close() { this.readyState = 2; }
  say(type: string, data: unknown, lastEventId = '') {
    this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data), lastEventId }));
  }
  fail(closed: boolean) {
    this.readyState = closed ? 2 : 0;
    this.dispatchEvent(new Event('error'));
  }
}
const cursorOf = (s: FakeEventSource) => new URL(s.url, 'http://x').searchParams.get('cursor');
const last = () => FakeEventSource.all.at(-1)!;

let got: ReceivedChange[];
let connection: LiveConnection;
const onPeople = vi.fn();
const onOpen = vi.fn();
const onLost = vi.fn();
const onMotion = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('EventSource', FakeEventSource);
  FakeEventSource.all = [];
  got = [];
  vi.clearAllMocks();
  connection = new LiveConnection('run.5', { onChanges: (changes) => got.push(...changes), onPeople, onMotion, onOpen, onLost });
  connection.start();
});
afterEach(() => {
  connection.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('LiveConnection', () => {
  it('starts from the page’s cursor and passes changes on', () => {
    expect(cursorOf(last())).toBe('run.5');
    last().say('hello', { missed: false }, 'run.5');
    expect(got).toEqual([]);
    last().say('change', { kind: 'tree' }, 'run.6');
    expect(got).toEqual([{ kind: 'tree' }]);
  });

  it('reloads everything when it missed something', () => {
    last().say('hello', { missed: true }, 'run.9');
    expect(got).toEqual([...EVERYTHING]);
  });

  it('leaves a stream that just ended to the browser, and retries after an error response', () => {
    last().say('change', { kind: 'tree' }, 'run.6');
    last().fail(false);
    vi.advanceTimersByTime(5_000);
    expect(FakeEventSource.all).toHaveLength(1);

    last().fail(true);
    vi.advanceTimersByTime(1_000);
    expect(FakeEventSource.all).toHaveLength(2);
    expect(cursorOf(last())).toBe('run.6');
    // Still failing: wait longer each time, but not forever.
    last().fail(true);
    vi.advanceTimersByTime(1_500);
    expect(FakeEventSource.all).toHaveLength(2);
    vi.advanceTimersByTime(500);
    expect(FakeEventSource.all).toHaveLength(3);
    for (let i = 0; i < 10; i += 1) { last().fail(true); vi.advanceTimersByTime(60_000); }
    expect(FakeEventSource.all).toHaveLength(13);
  });

  it('reconnects when the server goes silent, not while it pings', () => {
    for (let i = 0; i < 8; i += 1) { vi.advanceTimersByTime(25_000); last().say('ping', {}); }
    expect(FakeEventSource.all).toHaveLength(1);
    vi.advanceTimersByTime(80_000);
    expect(FakeEventSource.all).toHaveLength(2);
    expect(FakeEventSource.all[0].readyState).toBe(2);
  });

  it('passes on who is here, and says so when it can no longer know', () => {
    last().say('hello', { missed: false }, 'run.5');
    expect(onOpen).toHaveBeenCalledTimes(1);
    last().say('people', [{ name: 'Anna' }]);
    expect(onPeople).toHaveBeenCalledWith([{ name: 'Anna' }]);
    // An ordinary reconnect is not a loss.
    last().fail(false);
    vi.advanceTimersByTime(2_000);
    last().say('hello', { missed: false }, 'run.5');
    vi.advanceTimersByTime(30_000);
    expect(onLost).not.toHaveBeenCalled();
    last().fail(true);
    vi.advanceTimersByTime(3_000);
    last().fail(true);
    vi.advanceTimersByTime(7_000);
    expect(onLost).toHaveBeenCalledTimes(1);
  });

  it('stays closed after stop', () => {
    last().fail(true);
    connection.stop();
    vi.advanceTimersByTime(600_000);
    expect(FakeEventSource.all).toHaveLength(1);
  });
});
