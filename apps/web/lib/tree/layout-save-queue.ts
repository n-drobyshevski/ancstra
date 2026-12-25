/**
 * Sends layout changes to `PATCH /api/layouts/[id]`, one request at a time.
 *
 * Several people can have the same layout open, so each save names only the
 * cards that moved. Requests go out in order: an older save can never land
 * after a newer one. Moves that fail for a passing reason are kept and go out
 * with the next save, unless the card has moved again since.
 */
import type { Point } from './tween-positions';
import { ownWriteHeaders } from '../live/tab';
import type { PatchLayoutData } from '../validation';

export type LayoutChange = Omit<PatchLayoutData, 'mode'>;

/**
 * Wait this long after a move, so held arrow keys are not a save per step.
 * Kept short: browsers drop some requests sent while a page is closing, so a
 * drag should be on its way before the user can leave. Moves made while a
 * save is under way go out together in the next one.
 */
export const LAYOUT_SAVE_DELAY_MS = 100;
/** Browsers refuse `keepalive` requests above 64 KB in total. */
const KEEPALIVE_MAX_CHARS = 30_000;

interface Move {
  at: Point;
  /** Which queued change this position came from; a higher number is newer. */
  seq: number;
}

interface Task {
  layoutId: string;
  body: PatchLayoutData;
  /** Set for drags, which are retried when they fail. */
  moves?: Map<string, Move>;
  done: (ok: boolean) => void;
}

export class LayoutSaveQueue {
  private moves = new Map<string, Move>();
  private movesLayoutId: string | null = null;
  /** The newest change per card, so a failed older one is not sent again. */
  private latest = new Map<string, number>();
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private waiting: Task[] = [];
  private busy = false;
  private whenIdle: (() => void)[] = [];
  private changes = 0;

  /** `onMovesFailed` runs when dragged cards could not be saved. */
  constructor(private readonly onMovesFailed: () => void) {}

  /** Cards the user dragged. Saved together shortly after the last one. */
  move(layoutId: string, positions: Record<string, Point>): void {
    if (this.movesLayoutId !== layoutId) this.flush();
    this.changes += 1;
    this.movesLayoutId = layoutId;
    this.stamp(positions).forEach((m, id) => this.moves.set(id, m));
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), LAYOUT_SAVE_DELAY_MS);
  }

  /** Saves a change now. It replaces waiting drags of the same cards. */
  save(layoutId: string, change: LayoutChange): Promise<boolean> {
    if (this.movesLayoutId !== layoutId) this.flush();
    this.stamp(change.positions ?? {}).forEach((_, id) => this.moves.delete(id));
    return this.enqueue(layoutId, change);
  }

  /** Places people the layout doesn't have yet. Never moves anyone in it. */
  fill(layoutId: string, positions: Record<string, Point>): Promise<boolean> {
    return this.enqueue(layoutId, { mode: 'fill', positions });
  }

  /** Sends the waiting drags without waiting for the delay. */
  flush(): void {
    clearTimeout(this.timer);
    if (this.moves.size === 0 || !this.movesLayoutId) return;
    const moves = this.moves;
    this.moves = new Map();
    const positions = Object.fromEntries([...moves].map(([id, m]) => [id, m.at]));
    void this.enqueue(this.movesLayoutId, { positions }, moves);
  }

  /** Sends what is waiting; resolves once nothing is on its way. */
  settled(): Promise<void> {
    this.flush();
    return this.busy ? new Promise((resolve) => this.whenIdle.push(resolve)) : Promise.resolve();
  }

  /** Goes up with every change, so a caller can tell whether one happened meanwhile. */
  version(): number {
    return this.changes;
  }

  /** Cards whose move is not on the server, because it is waiting or failed. */
  unsaved(): ReadonlySet<string> {
    return new Set(this.moves.keys());
  }

  /** The page is going away: send everything at once, there is no later. */
  leave(): void {
    this.flush();
    const tasks = this.waiting;
    this.waiting = [];
    for (const task of tasks) void this.send(task);
  }

  private stamp(positions: Record<string, Point>): Map<string, Move> {
    const seq = ++this.seq;
    return new Map(Object.entries(positions).map(([id, at]) => {
      this.latest.set(id, seq);
      return [id, { at, seq }];
    }));
  }

  private enqueue(layoutId: string, body: PatchLayoutData, moves?: Map<string, Move>): Promise<boolean> {
    this.changes += 1;
    return new Promise((done) => {
      this.waiting.push({ layoutId, body, moves, done });
      void this.run();
    });
  }

  private async run(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    for (let task = this.waiting.shift(); task; task = this.waiting.shift()) await this.send(task);
    this.busy = false;
    for (const resolve of this.whenIdle.splice(0)) resolve();
  }

  private async send(task: Task): Promise<void> {
    const body = JSON.stringify(task.body);
    // Without a response the server may be unreachable for a moment: worth another try.
    let status = 0;
    try {
      const res = await fetch(`/api/layouts/${task.layoutId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...ownWriteHeaders() },
        body,
        // Lets the request finish when the page closes right after a drag.
        keepalive: body.length < KEEPALIVE_MAX_CHARS,
      });
      status = res.status;
    } catch {
      // Handled below as status 0.
    }
    const ok = status >= 200 && status < 300;
    if (!ok && task.moves) {
      if (status === 0 || status >= 500) this.keep(task.layoutId, task.moves);
      this.onMovesFailed();
    }
    task.done(ok);
  }

  /** Puts failed moves back for the next save. */
  private keep(layoutId: string, moves: Map<string, Move>): void {
    if (this.moves.size > 0 && this.movesLayoutId !== layoutId) return;
    this.movesLayoutId = layoutId;
    moves.forEach((m, id) => {
      if (this.latest.get(id) === m.seq) this.moves.set(id, m);
    });
  }
}
