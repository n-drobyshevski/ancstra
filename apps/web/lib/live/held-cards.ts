/**
 * Cards on this canvas that other people are dragging. They follow the other
 * person's hand, and until the move is saved the saved layout must not pull
 * them back.
 */
import type { Point } from '@/lib/tree/tween-positions';
import type { TabMotion } from './protocol';
import { towards } from './smooth';

/** A dropped card is saved about half a second later. If it isn't, it goes back. */
const SAVED_WITHIN_MS = 5_000;
/** For a tab that has left: only a save sent on its way out can still arrive. */
const SAVED_AFTER_LEAVING_MS = 1_500;

interface Hold {
  /** Who holds it. */
  tab: number;
  /** Where it is drawn, on its way to `to`. */
  at: Point;
  to: Point;
  /** Where it belongs if this move is never saved. */
  back: Point;
  /** Runs once the card is dropped. */
  timer: ReturnType<typeof setTimeout> | null;
  /** The drop is saved; only the last bit of the way is left. */
  saved: boolean;
}

const same = (a: Point | undefined, b: Point) => a?.x === b.x && a.y === b.y;

export class HeldCards {
  private readonly holds = new Map<string, Hold>();

  ids(): string[] {
    return [...this.holds.keys()];
  }

  readonly has = (id: string): boolean => this.holds.has(id);

  /**
   * What the tabs on this layout show now. `placeOf` says where a card is
   * here; undefined when it is missing or in this user's own hand. `putBack`
   * moves cards whose drag was never saved to where they belong.
   */
  update(
    tabs: readonly TabMotion[],
    placeOf: (id: string) => Point | undefined,
    putBack: (positions: Map<string, Point>) => void,
  ): void {
    // Drops first, so that someone else can take the card right away.
    const drags = new Map(tabs.map((t) => [t.tab, t.drag]));
    for (const [id, hold] of this.holds) {
      const drag = drags.get(hold.tab);
      const inHand = drag && !drag.done && id in drag.cards;
      if (inHand) {
        if (hold.timer) clearTimeout(hold.timer);
        hold.timer = null;
        hold.saved = false;
      } else {
        hold.timer ??= setTimeout(() => {
          this.holds.delete(id);
          putBack(new Map([[id, hold.back]]));
        }, drags.has(hold.tab) ? SAVED_WITHIN_MS : SAVED_AFTER_LEAVING_MS);
      }
    }
    for (const { tab, drag } of tabs) {
      for (const [id, [x, y]] of Object.entries(drag?.cards ?? {})) {
        const hold = this.holds.get(id);
        // Whoever took the card first keeps it until they let go.
        if (hold ? hold.tab !== tab && !hold.timer : drag!.done) continue;
        const place = placeOf(id);
        if (!place) {
          this.release(id);
          continue;
        }
        if (hold && hold.tab === tab) {
          hold.to = { x, y };
          continue;
        }
        if (hold?.timer && drag!.done) continue;
        this.release(id);
        this.holds.set(id, { tab, at: place, to: { x, y }, back: hold?.back ?? place, timer: null, saved: false });
      }
    }
  }

  /** Moves the cards on by one frame. Returns the ones that moved. */
  step(share: number): Map<string, Point> {
    const moved = new Map<string, Point>();
    for (const [id, hold] of this.holds) {
      if (same(hold.at, hold.to)) continue;
      hold.at = { x: towards(hold.at.x, hold.to.x, share), y: towards(hold.at.y, hold.to.y, share) };
      moved.set(id, hold.at);
      if (hold.saved && same(hold.at, hold.to)) this.release(id);
    }
    return moved;
  }

  /**
   * The saved layout was read again. Dropped cards whose new place is in it
   * become ordinary cards, once they have arrived there.
   */
  saved(before: Record<string, Point>, now: Record<string, Point>): void {
    for (const [id, hold] of this.holds) {
      const place = now[id];
      if (!place || same(before[id], place)) continue;
      hold.back = place;
      if (!hold.timer) continue;
      const asDropped = Math.hypot(place.x - hold.to.x, place.y - hold.to.y) < 1;
      if (asDropped) hold.to = place;
      // Letting go halfway would start a second animation where this one is.
      if (asDropped && !same(hold.at, place)) hold.saved = true;
      else this.release(id);
    }
  }

  /** This user took the card, or it is gone. */
  release(id: string): void {
    const timer = this.holds.get(id)?.timer;
    if (timer) clearTimeout(timer);
    this.holds.delete(id);
  }

  clear(): void {
    for (const id of this.ids()) this.release(id);
  }
}
