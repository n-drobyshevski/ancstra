/**
 * Passes changes from the requests that make them to the open `/api/live`
 * streams of the same family.
 *
 * It lives in memory, so it only works while one server process handles both.
 * That is how the app is hosted (one Railway replica). A second replica would
 * need a shared channel such as Redis pub/sub behind `publish`.
 */
import type { LiveChange } from './protocol';

export interface Published {
  /** Names this change; see `currentCursor`. */
  cursor: string;
  change: LiveChange;
  /** The tab that made the change, if it said so. */
  from: string | null;
}

export interface Subscriber {
  receive: (published: Published) => void;
  /** Ends the stream; the browser reconnects by itself. */
  close: () => void;
}

interface Bus {
  /** Tells this process from the one before a restart. */
  epoch: string;
  families: Map<string, { count: number; subscribers: Set<Subscriber> }>;
  shuttingDown: boolean;
}

// Next bundles pages and route handlers apart, each with its own copy of this
// module, so the state hangs on globalThis.
const KEY = Symbol.for('ancstra.live-bus');
const holder = globalThis as unknown as { [KEY]?: Bus };

function bus(): Bus {
  if (!holder[KEY]) {
    holder[KEY] = { epoch: crypto.randomUUID().slice(0, 8), families: new Map(), shuttingDown: false };
    process.once('SIGTERM', shutDown);
  }
  return holder[KEY];
}

function family(familyId: string) {
  const { families } = bus();
  let entry = families.get(familyId);
  if (!entry) families.set(familyId, (entry = { count: 0, subscribers: new Set() }));
  return entry;
}

/**
 * Where the family's changes are now. A browser that holds an older cursor,
 * or one from before a restart, has missed something.
 */
export function currentCursor(familyId: string): string {
  return `${bus().epoch}.${family(familyId).count}`;
}

export function publish(familyId: string, change: LiveChange, from: string | null = null): void {
  const entry = family(familyId);
  entry.count += 1;
  const published: Published = { cursor: currentCursor(familyId), change, from };
  for (const subscriber of [...entry.subscribers]) subscriber.receive(published);
}

export function subscribe(familyId: string, subscriber: Subscriber): () => void {
  const { subscribers } = family(familyId);
  subscribers.add(subscriber);
  return () => {
    subscribers.delete(subscriber);
  };
}

/**
 * True once this process was told to stop. Browsers whose stream just ended
 * may come back on a connection they still have to it. A stream opened then
 * would keep the old process running, deaf to what happens on the new one.
 */
export function isShuttingDown(): boolean {
  return bus().shuttingDown;
}

/** Open streams would keep the server from shutting down on a deploy. */
function shutDown(): void {
  bus().shuttingDown = true;
  closeAllStreams();
}

export function closeAllStreams(): void {
  for (const { subscribers } of bus().families.values()) {
    for (const subscriber of [...subscribers]) subscriber.close();
  }
}
