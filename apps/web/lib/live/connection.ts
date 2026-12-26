/**
 * The browser's end of `/api/live`. Keeps one event stream open and knows
 * which change it saw last, so after any gap (a deploy, a closed laptop, the
 * server ending the stream) the server can tell whether something was missed.
 */
import { EVERYTHING, LIVE_PING_MS, type MotionMessage, type OnlinePerson, type ReceivedChange } from './protocol';
import { tabName } from './tab';

const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 60_000;
/** Two missed pings and a bit: the connection is dead even if the browser doesn't know. */
const SILENCE_MS = LIVE_PING_MS * 2.5;
const SILENCE_CHECK_MS = 10_000;
/** Longer than an ordinary reconnect: from here on, who else is online is a guess. */
const LOST_MS = 10_000;

/** The first message of a stream. */
export interface Hello {
  /** Something changed since this tab's cursor. */
  missed: boolean;
  /** This user's id. */
  you: string;
  /** Lets this tab report motion while the stream is open. */
  ticket?: string;
}

export interface LiveEvents {
  onChanges: (changes: readonly ReceivedChange[]) => void;
  /** Who else is here now. */
  onPeople: (people: readonly OnlinePerson[]) => void;
  /** What the others' canvases show. */
  onMotion: (message: MotionMessage) => void;
  /** The server knows this tab, also after each reconnect. */
  onOpen: (hello: Hello) => void;
  /** Not connected for a while. */
  onLost: () => void;
}

export class LiveConnection {
  private source: EventSource | null = null;
  private retryIn = RETRY_MIN_MS;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private check: ReturnType<typeof setInterval> | undefined;
  private lost: ReturnType<typeof setTimeout> | undefined;
  private heardAt = 0;

  /** `cursor` is from when the page's data was read; see `currentCursor` in ./bus. */
  constructor(private cursor: string, private readonly events: LiveEvents) {}

  start(): void {
    this.connect();
    this.check = setInterval(() => {
      if (this.source && Date.now() - this.heardAt > SILENCE_MS) this.connect();
    }, SILENCE_CHECK_MS);
  }

  stop(): void {
    clearInterval(this.check);
    clearTimeout(this.retry);
    clearTimeout(this.lost);
    this.source?.close();
    this.source = null;
  }

  private connect(): void {
    clearTimeout(this.retry);
    this.source?.close();
    this.heardAt = Date.now();
    const source = new EventSource(`/api/live?${new URLSearchParams({ client: tabName(), cursor: this.cursor })}`);
    this.source = source;

    source.addEventListener('hello', (e) => {
      this.heard(e);
      this.retryIn = RETRY_MIN_MS;
      clearTimeout(this.lost);
      this.lost = undefined;
      const hello = JSON.parse(e.data) as Hello;
      this.events.onOpen(hello);
      if (hello.missed) this.events.onChanges(EVERYTHING);
    });
    source.addEventListener('change', (e) => {
      this.heard(e);
      this.events.onChanges([JSON.parse(e.data) as ReceivedChange]);
    });
    source.addEventListener('people', (e) => {
      this.heard(e);
      this.events.onPeople(JSON.parse(e.data) as OnlinePerson[]);
    });
    source.addEventListener('motion', (e) => {
      this.heard(e);
      this.events.onMotion(JSON.parse(e.data) as MotionMessage);
    });
    source.addEventListener('ping', (e) => this.heard(e));
    source.addEventListener('error', () => {
      if (this.source === source) this.lost ??= setTimeout(() => this.events.onLost(), LOST_MS);
      // When the stream just ends, the browser reconnects by itself. After an
      // error response, such as a 502 during a deploy, it gives up for good.
      if (this.source !== source || source.readyState !== EventSource.CLOSED) return;
      this.source = null;
      this.retry = setTimeout(() => this.connect(), this.retryIn);
      this.retryIn = Math.min(this.retryIn * 2, RETRY_MAX_MS);
    });
  }

  private heard(e: MessageEvent): void {
    this.heardAt = Date.now();
    if (e.lastEventId) this.cursor = e.lastEventId;
  }
}
