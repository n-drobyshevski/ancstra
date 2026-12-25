/**
 * The browser's side of motion: what other people's canvases show right now
 * (pointers, views, cards being dragged), telling them what this one shows,
 * and whose view this tab follows.
 */
import {
  LIVE_TICKET_HEADER, MAX_DRAGGED_CARDS, MOTION_PATH, STILL,
  type Motion, type MotionMessage, type TabMotion, type XY,
} from './protocol';

/** At most this often. Whoever watches smooths over the steps in between. */
const SEND_EVERY_MS = 80;
const RETRY_MS = 1_000;

export interface Followed {
  userId: string;
  name: string;
  color: number;
}

/** What the canvas itself knows; the rest of Motion is kept here. */
export type CanvasMotion = Pick<Motion, 'layoutId' | 'cursor' | 'view'>;

type Seen = TabMotion & { seenAt: number };
const NONE: readonly number[] = [];

export class MotionClient {
  private readonly tabs = new Map<number, Seen>();
  private readonly listeners = new Set<() => void>();
  private heard = 0;
  private cursors: { layoutId: string | null; tabs: readonly number[] } = { layoutId: null, tabs: NONE };

  private me: string | null = null;
  private leader: Followed | null = null;

  private canvas: (() => CanvasMotion) | null = null;
  private drag: Motion['drag'] = null;
  private ticket: string | null = null;
  /** Whether anyone is here to see it. Alone, a tab sends nothing. */
  private watched = false;
  private dirty = false;
  private sending = false;
  private notBefore = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** What the server has from this tab. */
  private told = JSON.stringify(STILL);

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private notify(): void {
    for (const listener of [...this.listeners]) listener();
  }

  // What the others show.

  show({ all, tabs, gone = [] }: MotionMessage): void {
    if (all) this.tabs.clear();
    for (const tab of gone) this.tabs.delete(tab);
    for (const motion of tabs) this.tabs.set(motion.tab, { ...motion, seenAt: (this.heard += 1) });
    this.notify();
  }

  cursorOf(tab: number): XY | null {
    return this.tabs.get(tab)?.cursor ?? null;
  }

  userOf(tab: number): string | undefined {
    return this.tabs.get(tab)?.userId;
  }

  tabsOn(layoutId: string): TabMotion[] {
    return [...this.tabs.values()].filter((t) => t.layoutId === layoutId);
  }

  /** The tabs with a pointer on this layout. The same array until one comes or goes. */
  cursorsOn(layoutId: string | null): readonly number[] {
    const now = layoutId ? this.tabsOn(layoutId).filter((t) => t.cursor).map((t) => t.tab) : NONE;
    const { layoutId: id, tabs } = this.cursors;
    if (id !== layoutId || tabs.length !== now.length || tabs.some((t, i) => t !== now[i])) {
      this.cursors = { layoutId, tabs: now };
    }
    return this.cursors.tabs;
  }

  /** The tab where this user did something last, of those that show a layout. */
  private latestOf(userId: string): Seen | null {
    let latest: Seen | null = null;
    for (const t of this.tabs.values()) {
      if (t.userId === userId && t.layoutId && (!latest || t.seenAt > latest.seenAt)) latest = t;
    }
    return latest;
  }

  /**
   * What this user sees of the layout. If they follow someone, that is what
   * the other one sees. Null when they are elsewhere or in the end follow us.
   */
  viewOf(userId: string, layoutId: string | null): NonNullable<Motion['view']> | null {
    const asked = new Set<string>();
    for (let id: string | null = userId; id && !asked.has(id);) {
      asked.add(id);
      const tab = this.latestOf(id);
      if (!tab || tab.layoutId !== layoutId) return null;
      if (!tab.following) return tab.view;
      id = tab.following;
    }
    return null;
  }

  followsMe(userId: string): boolean {
    return this.me !== null && this.latestOf(userId)?.following === this.me;
  }

  // Whose view this tab follows.

  readonly followed = (): Followed | null => this.leader;

  follow(person: Followed): void {
    this.leader = person;
    this.notify();
    this.changed();
  }

  readonly stopFollowing = (): void => {
    if (!this.leader) return;
    this.leader = null;
    this.notify();
    this.changed();
  };

  // What this tab shows.

  /** The canvas is open. `read` is called whenever there is something to send. */
  open(read: () => CanvasMotion): () => void {
    this.canvas = read;
    this.changed();
    return () => {
      if (this.canvas !== read) return;
      this.canvas = null;
      this.drag = null;
      this.changed();
    };
  }

  /** The pointer, the view or the layout may have changed. */
  changed(): void {
    this.dirty = true;
    this.schedule();
  }

  /** This user is dragging cards, or has just dropped them. */
  dragging(cards: Record<string, XY>, done: boolean): void {
    if (done && !this.drag) return;
    this.stopFollowing();
    this.drag = Object.keys(cards).length <= MAX_DRAGGED_CARDS ? { cards, done } : null;
    this.changed();
  }

  /** The page is closing: don't leave a pointer behind. */
  leave(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    void this.send(STILL);
  }

  // The connection.

  /** The stream is open, also after each reconnect. */
  opened({ ticket, you }: { ticket?: string; you?: string }): void {
    this.ticket = ticket ?? null;
    this.me = you ?? null;
    // A server that has restarted knows nothing of this tab.
    this.told = '';
    this.changed();
  }

  /** Whether anyone else is here. */
  watchedBy(count: number): void {
    const before = this.watched;
    this.watched = count > 0;
    if (this.watched && !before) this.changed();
  }

  closed(): void {
    this.ticket = null;
    this.watched = false;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.leader = null;
    this.tabs.clear();
    this.notify();
  }

  private schedule(): void {
    if (!this.dirty || !this.ticket || !this.watched || this.timer || this.sending) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.send();
    }, Math.max(0, this.notBefore - Date.now()));
  }

  private read(): Motion {
    if (!this.canvas) return STILL;
    const { layoutId, cursor, view } = this.canvas();
    const following = this.leader?.userId ?? null;
    // Two people who follow each other would otherwise zoom each other out forever.
    return { layoutId, cursor, view: following ? null : view, following, drag: this.drag };
  }

  private async send(motion = this.read()): Promise<void> {
    const { ticket } = this;
    if (!ticket || !this.watched) return;
    this.dirty = false;
    const body = JSON.stringify(motion);
    if (body === this.told) return;
    this.sending = true;
    this.notBefore = Date.now() + SEND_EVERY_MS;
    const status = await fetch(MOTION_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [LIVE_TICKET_HEADER]: ticket },
      body,
      keepalive: true,
    }).then((r) => r.status, () => 0);
    this.sending = false;
    if (status === 204) {
      if (this.ticket === ticket) this.told = body;
      // A drop is news once.
      if (motion.drag?.done && this.drag === motion.drag) this.drag = null;
    } else if (status !== 400) {
      this.dirty = true;
      this.notBefore = Date.now() + RETRY_MS;
      // The stream has ended. The next one brings a new ticket.
      if (status === 409 && this.ticket === ticket) this.ticket = null;
    }
    this.schedule();
  }
}
