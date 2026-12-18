/**
 * Packs the rectangles of unconnected clusters into a compact, roughly
 * viewport-shaped area. Pure and deterministic.
 *
 * Item 0 is the main cluster: it stays at the origin and is never moved. The
 * other items are shelf-packed (first-fit decreasing height, the approach of
 * potpack / ELK RectPacking) into a block placed either to the right of the
 * main cluster (top-aligned) or below it (left-aligned). The shelf width and
 * the side are chosen by trying a fixed set of candidate widths and keeping
 * the layout whose overall bounding box is closest to the target aspect
 * ratio (ties: smaller area, then the "right" side).
 *
 * Order inside the block is height descending, then input index ascending,
 * so callers pass items in a stable order (e.g. by earliest person) and a
 * new small cluster only shifts the items that follow it on its shelf.
 */

export interface PackItem {
  w: number;
  h: number;
}

export interface PackOptions {
  /** Space between clusters, both axes. */
  gap: number;
  /** Target width / height of the whole drawing. Default 16:10. */
  aspectRatio?: number;
}

export interface PackedPosition {
  x: number;
  y: number;
}

const CANDIDATE_WIDTHS = 32;

function shelfPack(
  items: PackItem[],
  order: number[],
  maxWidth: number,
  gap: number,
): { positions: Map<number, PackedPosition>; w: number; h: number } {
  const positions = new Map<number, PackedPosition>();
  let x = 0;
  let y = 0;
  let shelfH = 0;
  let usedW = 0;
  for (const i of order) {
    const { w, h } = items[i];
    if (x > 0 && x + w > maxWidth) {
      y += shelfH + gap;
      x = 0;
      shelfH = 0;
    }
    positions.set(i, { x, y });
    x += w + gap;
    shelfH = Math.max(shelfH, h);
    usedW = Math.max(usedW, x - gap);
  }
  return { positions, w: usedW, h: y + shelfH };
}

export function packClusters(items: PackItem[], opts: PackOptions): PackedPosition[] {
  const out: PackedPosition[] = items.map(() => ({ x: 0, y: 0 }));
  if (items.length <= 1) return out;
  const { gap } = opts;
  const target = opts.aspectRatio && opts.aspectRatio > 0 ? opts.aspectRatio : 1.6;
  const main = items[0];

  const order: number[] = [];
  for (let i = 1; i < items.length; i += 1) order.push(i);
  order.sort((a, b) => items[b].h - items[a].h || a - b);

  let minW = 0;
  let totalW = 0;
  for (const i of order) {
    minW = Math.max(minW, items[i].w);
    totalW += items[i].w + gap;
  }
  totalW -= gap;
  const hi = Math.max(minW, totalW);

  let best: { score: number; area: number; side: number; ox: number; oy: number; pack: ReturnType<typeof shelfPack> } | null = null;
  for (const side of [0, 1]) {
    for (let k = 0; k < CANDIDATE_WIDTHS; k += 1) {
      const maxWidth = minW * Math.pow(hi / minW, k / (CANDIDATE_WIDTHS - 1));
      const pack = shelfPack(items, order, maxWidth, gap);
      const right = side === 0;
      const ox = right ? main.w + gap : 0;
      const oy = right ? 0 : main.h + gap;
      const w = right ? main.w + gap + pack.w : Math.max(main.w, pack.w);
      const h = right ? Math.max(main.h, pack.h) : main.h + gap + pack.h;
      const score = Math.abs(Math.log(w / h / target));
      const area = w * h;
      if (
        !best ||
        score < best.score - 1e-9 ||
        (Math.abs(score - best.score) <= 1e-9 && area < best.area - 1e-9)
      ) {
        best = { score, area, side, ox, oy, pack };
      }
    }
  }
  if (best) {
    for (const [i, p] of best.pack.positions) out[i] = { x: p.x + best.ox, y: p.y + best.oy };
  }
  return out;
}
