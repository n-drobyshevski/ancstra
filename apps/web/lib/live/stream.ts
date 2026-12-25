/** The body of `GET /api/live`: a family's changes as server-sent events. */
import { currentCursor, subscribe } from './bus';
import { LIVE_PING_MS, type ReceivedChange } from './protocol';

/**
 * Streams end after at most this long and the browser reconnects at once.
 * Reconnecting checks access again, so someone removed from the family stops
 * hearing about changes, and it stays below the host's own 15-minute limit.
 */
const MAX_AGE_MS = 5 * 60_000;
/** This many unread messages means the browser is gone or stuck. */
const MAX_UNREAD = 100;

export function liveStream({ familyId, client, cursor, signal }: {
  familyId: string;
  /** The tab's own name, to mark the changes it made itself. */
  client: string | null;
  /** The last change the browser knows of, if any. */
  cursor: string | null;
  signal: AbortSignal;
}): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let stop = () => {};

  return new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      const send = (event: string, data: unknown, id?: string) => {
        if (!open) return;
        if ((controller.desiredSize ?? 0) < -MAX_UNREAD) return close();
        const idLine = id ? `id: ${id}\n` : '';
        controller.enqueue(encoder.encode(`${idLine}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      const release = () => {
        open = false;
        unsubscribe();
        clearInterval(ping);
        clearTimeout(expiry);
        signal.removeEventListener('abort', close);
      };
      const close = () => {
        if (!open) return;
        release();
        controller.close();
      };
      stop = release;

      const unsubscribe = subscribe(familyId, {
        receive: ({ cursor: at, change, from }) => {
          const received: ReceivedChange = from !== null && from === client ? { ...change, own: true } : change;
          send('change', received, at);
        },
        close,
      });
      const ping = setInterval(() => send('ping', {}), LIVE_PING_MS);
      // Spread out, so everyone who connected after a deploy doesn't come back together.
      const expiry = setTimeout(close, MAX_AGE_MS * (0.8 + Math.random() * 0.2));
      signal.addEventListener('abort', close);
      if (signal.aborted) return close();

      // Subscribed first, so nothing falls between this check and the stream.
      controller.enqueue(encoder.encode('retry: 1000\n\n'));
      const now = currentCursor(familyId);
      send('hello', { missed: cursor !== now }, now);
    },
    cancel() {
      stop();
    },
  });
}
