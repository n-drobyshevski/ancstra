/**
 * Separates the horizontal "bus" lines of families whose child lines would
 * otherwise run together.
 *
 * Every parent → child line drops from the parents to a horizontal bus
 * halfway down to the children's row, then to each child. Two families on
 * the same row whose buses overlap or nearly touch (two brothers with
 * children side by side, a man with two wives) draw one long line, and
 * nobody can tell whose child is whose. Here each such group gets its own
 * height in the gap, ordered so as few lines as possible cross.
 */

export interface Bus {
  /** Family id; one family can have children on several rows. */
  familyId: string;
  /** x of the vertical line that comes down from the parents. */
  trunkX: number;
  /** x of each child's drop line. */
  childXs: number[];
  /** Bottom of the parents' cards. */
  parentBottomY: number;
  /** Top of the children's cards. */
  childTopY: number;
}

/** Key of one family's bus on one child row. */
export function busKey(familyId: string, childTopY: number): string {
  return `${familyId}|${Math.round(childTopY)}`;
}

/** Buses closer than this read as one line. */
const TOUCH = 24;
/** Preferred vertical distance between two lanes. */
const LANE_STEP = 12;
/** Groups larger than this are ordered by trunk position, not by search. */
const MAX_SEARCH = 6;

interface Span extends Bus {
  key: string;
  x0: number;
  x1: number;
}

/**
 * Lines that cross when `upper` is drawn above `lower`: upper's child drops
 * go down through lower's bus, and lower's trunk comes down through upper's.
 */
function crossings(upper: Span, lower: Span): number {
  let n = 0;
  for (const x of upper.childXs) if (x > lower.x0 && x < lower.x1) n += 1;
  if (lower.trunkX > upper.x0 && lower.trunkX < upper.x1) n += 1;
  return n;
}

function bestOrder(group: Span[]): Span[] {
  if (group.length > MAX_SEARCH) {
    return [...group].sort((a, b) => a.trunkX - b.trunkX);
  }
  let best = group;
  let bestCost = Infinity;
  const permute = (rest: Span[], acc: Span[], cost: number) => {
    if (cost >= bestCost) return;
    if (rest.length === 0) {
      bestCost = cost;
      best = acc;
      return;
    }
    for (let i = 0; i < rest.length; i += 1) {
      const next = rest[i]!;
      let add = 0;
      for (const above of acc) add += crossings(above, next);
      permute([...rest.slice(0, i), ...rest.slice(i + 1)], [...acc, next], cost + add);
    }
  };
  // Start from trunk order so ties keep the left family on top.
  permute([...group].sort((a, b) => a.trunkX - b.trunkX), [], 0);
  return best;
}

/**
 * Vertical offset of each bus from the middle of its gap, keyed by
 * {@link busKey}. Buses that touch nothing are left out (offset 0).
 */
export function assignBusLanes(buses: Bus[]): Map<string, number> {
  const out = new Map<string, number>();
  // One span per family and child row: siblings share one bus.
  const spans = new Map<string, Span>();
  for (const b of buses) {
    const key = busKey(b.familyId, b.childTopY);
    const xs = [b.trunkX, ...b.childXs];
    const prev = spans.get(key);
    if (prev) {
      prev.childXs.push(...b.childXs);
      prev.x0 = Math.min(prev.x0, ...xs);
      prev.x1 = Math.max(prev.x1, ...xs);
    } else {
      spans.set(key, { ...b, childXs: [...b.childXs], key, x0: Math.min(...xs), x1: Math.max(...xs) });
    }
  }

  // Buses in the same gap: same parent row and same child row.
  const gaps = new Map<string, Span[]>();
  for (const s of spans.values()) {
    const g = `${Math.round(s.parentBottomY)}|${Math.round(s.childTopY)}`;
    const list = gaps.get(g);
    if (list) list.push(s);
    else gaps.set(g, [s]);
  }

  for (const list of gaps.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.x0 - b.x0);
    // Groups of buses that overlap or nearly touch, chained left to right.
    let group: Span[] = [list[0]!];
    let reach = list[0]!.x1;
    const groups: Span[][] = [];
    for (const s of list.slice(1)) {
      if (s.x0 <= reach + TOUCH) {
        group.push(s);
        reach = Math.max(reach, s.x1);
      } else {
        groups.push(group);
        group = [s];
        reach = s.x1;
      }
    }
    groups.push(group);

    for (const g of groups) {
      if (g.length < 2) continue;
      const gap = g[0]!.childTopY - g[0]!.parentBottomY;
      // Keep every lane at least a few px from both rows of cards.
      const step = Math.min(LANE_STEP, (gap * 0.7) / (g.length - 1));
      const order = bestOrder(g);
      order.forEach((s, i) => {
        out.set(s.key, (i - (order.length - 1) / 2) * step);
      });
    }
  }
  return out;
}
