/**
 * Passes changes from the requests that make them to the open `/api/live`
 * streams of the same family.
 *
 * It lives in memory, so it only works while one server process handles both.
 * That is how the app is hosted (one Railway replica). A second replica would
 * need a shared channel such as Redis pub/sub behind `publish`.
 */
import { processWide } from './process-wide';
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

function bus(): Bus {
  return processWide('live-bus', () => {
    process.once('SIGTERM', shutDown);
    return { epoch: crypto.randomUUID().slice(0, 8), families: new Map(), shuttingDown: false };
  });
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
  for (const familyId of bus().families.keys()) closeStreams(familyId);
}

/** Ends a family's open streams. Each browser comes back at once, and its access is checked again. */
export function closeStreams(familyId: string): void {
  for (const subscriber of [...family(familyId).subscribers]) subscriber.close();
}
