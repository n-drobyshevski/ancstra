/**
 * Packs the rectangles of unconnected clusters so that the whole drawing can
 * be shown as large as possible. Pure and deterministic.
 *
 * Item 0 is the main cluster: it stays at the origin and is never moved. The
 * others go in by height descending, then input index, each to the highest
 * free spot under or beside what is already there, leftmost first (the
 * "skyline" heuristic for strip packing). Callers pass items in a stable order
 * (e.g. by earliest person), so a new small cluster only shifts the ones after
 * it.
 *
 * People with no relatives (`singles`) are one block of equal cards. Its number
 * of columns is free, so it goes in last and takes the shape that fits best.
 *
 * The strip width is chosen by trying a fixed set of widths. The best one
 * needs the least zooming out: a drawing w × h fits a viewport of the target
 * aspect ratio at a scale of 1 / max(w / aspect, h). Scoring the aspect ratio
 * itself would accept any amount of empty space, as long as the outline has
 * the right shape.
 */

export interface PackItem {
  w: number;
  h: number;
}

export interface PackOptions {
  /** Space between clusters, side by side. */
  gap: number;
  /** Space between clusters, one above the other. Defaults to `gap`. */
  gapY?: number;
  /** Target width / height of the whole drawing. Default 16:10. */
  aspectRatio?: number;
}

export interface SinglesBlock {
  count: number;
  /** Size of one card and the space between two of them. */
  w: number;
  h: number;
  gapX: number;
  gapY: number;
}

export interface PackedPosition {
  x: number;
  y: number;
}

export interface Packing {
  positions: PackedPosition[];
  /** Where the block of single cards starts and how many it has per row. */
  singles: (PackedPosition & { columns: number }) | null;
}

const CANDIDATE_WIDTHS = 32;
const EPSILON = 1e-6;

/** Lower outline of what has been placed: steps from left to right. */
interface Step {
  x: number;
  w: number;
  y: number;
}

/** Highest spot, then leftmost, where a w × h rectangle fits the strip. */
function findSpot(skyline: Step[], w: number, stripWidth: number): PackedPosition | null {
  let best: PackedPosition | null = null;
  for (let i = 0; i < skyline.length; i += 1) {
    const { x } = skyline[i];
    if (x + w > stripWidth + EPSILON) break;
    let y = 0;
    for (let j = i; j < skyline.length && skyline[j].x < x + w - EPSILON; j += 1) y = Math.max(y, skyline[j].y);
    if (!best || y < best.y - EPSILON) best = { x, y };
  }
  return best;
}

function addToSkyline(skyline: Step[], x: number, w: number, y: number): Step[] {
  const end = x + w;
  const out: Step[] = [];
  let added = false;
  for (const s of skyline) {
    const sEnd = s.x + s.w;
    if (sEnd <= x + EPSILON || s.x >= end - EPSILON) {
      if (!added && s.x >= end - EPSILON) {
        out.push({ x, w, y });
        added = true;
      }
      out.push(s);
      continue;
    }
    if (s.x < x - EPSILON) out.push({ x: s.x, w: x - s.x, y: s.y });
    if (!added) {
      out.push({ x, w, y });
      added = true;
    }
    if (sEnd > end + EPSILON) out.push({ x: end, w: sEnd - end, y: s.y });
  }
  if (!added) out.push({ x, w, y });
  return out;
}

const blockSize = (s: SinglesBlock, columns: number): PackItem => {
  const rows = Math.ceil(s.count / columns);
  return { w: columns * s.w + (columns - 1) * s.gapX, h: rows * s.h + (rows - 1) * s.gapY };
};

/** Column counts worth trying: one per number of rows, up to a full row. */
function columnChoices(s: SinglesBlock): number[] {
  const out = new Set<number>();
  for (let rows = 1; rows <= s.count; rows = Math.max(rows + 1, Math.floor(rows * 1.25))) {
    out.add(Math.ceil(s.count / rows));
  }
  return [...out];
}

export function packClusters(items: PackItem[], opts: PackOptions, singles?: SinglesBlock): Packing {
  const gapX = opts.gap;
  const gapY = opts.gapY ?? opts.gap;
  const aspect = opts.aspectRatio && opts.aspectRatio > 0 ? opts.aspectRatio : 1.6;
  const columns = singles && singles.count > 0 ? columnChoices(singles) : [];

  const order = items.map((_, i) => i).slice(1);
  order.sort((a, b) => items[b].h - items[a].h || a - b);

  // From the widest cluster on its own to everything in one row.
  let minWidth = columns.length ? singles!.w : 0;
  let maxWidth = columns.length ? blockSize(singles!, singles!.count).w : 0;
  for (const it of items) {
    minWidth = Math.max(minWidth, it.w);
    maxWidth += it.w + gapX;
  }
  maxWidth = Math.max(minWidth, maxWidth);

  let best: { packing: Packing; scale: number; area: number } | null = null;
  const keepIfBetter = (packing: Packing, w: number, h: number) => {
    const scale = Math.max(w / aspect, h);
    const area = w * h;
    if (
      !best ||
      scale < best.scale - EPSILON ||
      (scale <= best.scale + EPSILON && area < best.area - EPSILON)
    ) {
      best = { packing, scale, area };
    }
  };

  for (let k = 0; k < CANDIDATE_WIDTHS; k += 1) {
    const stripWidth = minWidth * Math.pow(maxWidth / minWidth, k / (CANDIDATE_WIDTHS - 1));
    const positions: PackedPosition[] = items.map(() => ({ x: 0, y: 0 }));
    // Every rectangle takes its gap along, so neighbours keep their distance;
    // the strip is one gap wider to make up for the last one in a row.
    let skyline: Step[] = [{ x: 0, w: stripWidth + gapX, y: 0 }];
    let w = 0;
    let h = 0;
    const place = (i: number, at: PackedPosition) => {
      positions[i] = at;
      w = Math.max(w, at.x + items[i].w);
      h = Math.max(h, at.y + items[i].h);
      skyline = addToSkyline(skyline, at.x, items[i].w + gapX, at.y + items[i].h + gapY);
    };
    if (items.length) place(0, { x: 0, y: 0 });
    for (const i of order) place(i, findSpot(skyline, items[i].w + gapX, stripWidth + gapX)!);

    if (!columns.length) {
      keepIfBetter({ positions, singles: null }, w, h);
      continue;
    }
    for (const c of columns) {
      const block = blockSize(singles!, c);
      const at = findSpot(skyline, block.w + gapX, stripWidth + gapX);
      if (!at) continue;
      keepIfBetter(
        { positions, singles: { ...at, columns: c } },
        Math.max(w, at.x + block.w),
        Math.max(h, at.y + block.h),
      );
    }
  }
  return best!.packing;
}
