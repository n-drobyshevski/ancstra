/**
 * Geometry of the tree's group frames. Pure: laid-out nodes and member ids in,
 * rectangles out. Frames are drawn from the layout and never move a node.
 *
 * Pieces. A group's visible members are split into pieces (union-find). Two
 * members share a piece when
 *  - they sit on the same row and their padded rects touch or are at most
 *    one `nodeGap` apart horizontally, or
 *  - they are on rows at most one `rowStep` (one generation) apart and their
 *    padded rects overlap horizontally.
 * A piece gets one rounded rect (bounding box + padding).
 *
 * Non-members. If a piece's rect would cover the centre of a node that is not
 * a member, the piece is cut into per-row runs; a run that still covers such a
 * node is cut at it. A frame therefore never claims someone outside the group.
 *
 * Labels. The largest piece of a group carries the full label (name + member
 * count); other pieces carry the name only.
 *
 * Overlaps. Frames are returned bottom to top: larger first, so a smaller
 * frame is drawn over a larger one. A frame that contains the frame of another
 * group grows by `insetStep` per nesting level, which leaves the inner border
 * visible inside the outer one.
 */

export interface FrameNode {
  id: string;
  /** Top-left corner. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FrameGroup {
  id: string;
  /** Person ids in the group; ids with no node (hidden by filters or collapse) are ignored. */
  memberIds: readonly string[];
}

export interface FrameOptions {
  /** Padding between the outermost members and the frame edge. */
  padding: number;
  /** Largest horizontal gap that still joins two members on one row. */
  nodeGap: number;
  /** Distance between generations (row top to row top). */
  rowStep: number;
  /** Extra growth per nesting level. */
  insetStep: number;
}

export interface GroupFrame {
  /** Stable key: `<groupId>:<n>`, n by position (left→right, top→bottom). */
  key: string;
  groupId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Visible members in this piece. */
  memberIds: string[];
  /** Members of the whole group that are on the canvas (for the chip). */
  groupMemberCount: number;
  /** `full`: name + count; `name`: name only. */
  label: 'full' | 'name';
  /** Nesting level, 1 = not containing another group's frame. */
  level: number;
}

interface Box {
  l: number;
  t: number;
  r: number;
  b: number;
}

const boxOf = (n: FrameNode): Box => ({ l: n.x, t: n.y, r: n.x + n.width, b: n.y + n.height });
const centre = (n: FrameNode) => ({ x: n.x + n.width / 2, y: n.y + n.height / 2 });

function boundsOf(nodes: readonly FrameNode[], pad: number): Box {
  let l = Infinity;
  let t = Infinity;
  let r = -Infinity;
  let b = -Infinity;
  for (const n of nodes) {
    const x = boxOf(n);
    l = Math.min(l, x.l);
    t = Math.min(t, x.t);
    r = Math.max(r, x.r);
    b = Math.max(b, x.b);
  }
  return { l: l - pad, t: t - pad, r: r + pad, b: b + pad };
}

const area = (b: Box) => (b.r - b.l) * (b.b - b.t);
const covers = (b: Box, x: number, y: number) => x > b.l && x < b.r && y > b.t && y < b.b;

function findRoot(parent: number[], i: number): number {
  while (parent[i] !== i) {
    parent[i] = parent[parent[i]];
    i = parent[i];
  }
  return i;
}

/** Split members into pieces that sit close together. */
function splitIntoPieces(members: readonly FrameNode[], o: FrameOptions): FrameNode[][] {
  const sorted = [...members].sort((a, b) => a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1));
  const parent = sorted.map((_, i) => i);
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j];
      const dy = b.y - a.y;
      if (dy > o.rowStep + 1) break; // sorted by y: nothing further can be within a generation
      // Gap between the two padded rects along x (negative = overlap).
      const gapX = Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width) - 2 * o.padding;
      const sameRow = dy < Math.min(a.height, b.height) / 2;
      const join = sameRow ? gapX <= o.nodeGap : gapX < 0;
      if (join) parent[findRoot(parent, j)] = findRoot(parent, i);
    }
  }
  const byRoot = new Map<number, FrameNode[]>();
  sorted.forEach((n, i) => {
    const r = findRoot(parent, i);
    const list = byRoot.get(r);
    if (list) list.push(n);
    else byRoot.set(r, [n]);
  });
  return [...byRoot.values()];
}

/** Rows of a piece: nodes whose tops are within half a node height share a row. */
function rowsOf(nodes: readonly FrameNode[]): FrameNode[][] {
  const sorted = [...nodes].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: FrameNode[][] = [];
  for (const n of sorted) {
    const row = rows[rows.length - 1];
    if (row && n.y - row[0].y < Math.min(n.height, row[0].height) / 2) row.push(n);
    else rows.push([n]);
  }
  return rows.map((r) => r.sort((a, b) => a.x - b.x));
}

/** A rect around `nodes`, cut at any non-member centre it would cover; returns the node sets to frame. */
function cutAtOutsiders(nodes: FrameNode[], outsiders: readonly FrameNode[], pad: number): FrameNode[][] {
  const box = boundsOf(nodes, pad);
  const blocker = outsiders.find((o) => {
    const c = centre(o);
    return covers(box, c.x, c.y);
  });
  if (!blocker) return [nodes];
  if (nodes.length === 1) return [nodes];
  const rows = rowsOf(nodes);
  if (rows.length > 1) return rows.flatMap((row) => cutAtOutsiders(row, outsiders, pad));
  // One row: cut at the blocker's centre.
  const cx = centre(blocker).x;
  const left = nodes.filter((n) => centre(n).x < cx);
  const right = nodes.filter((n) => centre(n).x >= cx);
  if (left.length === 0 || right.length === 0) return [nodes]; // cannot cut further
  return [...cutAtOutsiders(left, outsiders, pad), ...cutAtOutsiders(right, outsiders, pad)];
}

export function computeGroupFrames(
  nodes: readonly FrameNode[],
  groups: readonly FrameGroup[],
  options: FrameOptions,
): GroupFrame[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  interface Draft {
    groupId: string;
    box: Box;
    memberIds: string[];
    groupMemberCount: number;
    label: 'full' | 'name';
    level: number;
  }
  const drafts: Draft[] = [];

  for (const group of groups) {
    const memberSet = new Set<string>();
    const members: FrameNode[] = [];
    for (const id of group.memberIds) {
      const node = byId.get(id);
      if (node && !memberSet.has(id)) {
        memberSet.add(id);
        members.push(node);
      }
    }
    if (members.length === 0) continue;
    const outsiders = nodes.filter((n) => !memberSet.has(n.id));

    const pieces: FrameNode[][] = [];
    for (const piece of splitIntoPieces(members, options)) {
      pieces.push(...cutAtOutsiders(piece, outsiders, options.padding));
    }
    const made = pieces.map((p) => ({ nodes: p, box: boundsOf(p, options.padding) }));
    // Largest piece (most members, then area, then top-left) carries the full label.
    let best = 0;
    made.forEach((m, i) => {
      const cur = made[best];
      if (
        m.nodes.length > cur.nodes.length ||
        (m.nodes.length === cur.nodes.length && area(m.box) > area(cur.box)) ||
        (m.nodes.length === cur.nodes.length && area(m.box) === area(cur.box) && (m.box.t < cur.box.t || (m.box.t === cur.box.t && m.box.l < cur.box.l)))
      ) {
        best = i;
      }
    });
    made.forEach((m, i) =>
      drafts.push({
        groupId: group.id,
        box: m.box,
        memberIds: m.nodes.map((n) => n.id).sort(),
        groupMemberCount: members.length,
        label: i === best ? 'full' : 'name',
        level: 1,
      }),
    );
  }

  // Nesting: a frame that contains a smaller frame of another group grows per level.
  const ascending = [...drafts].sort((a, b) => area(a.box) - area(b.box));
  for (const outer of ascending) {
    let inner = 0;
    for (const other of ascending) {
      if (other === outer || other.groupId === outer.groupId) continue;
      if (area(other.box) >= area(outer.box)) continue;
      const o = outer.box;
      const i = other.box;
      if (i.l >= o.l && i.r <= o.r && i.t >= o.t && i.b <= o.b) inner = Math.max(inner, other.level);
    }
    outer.level = inner + 1;
  }
  for (const d of drafts) {
    const grow = options.insetStep * (d.level - 1);
    d.box = { l: d.box.l - grow, t: d.box.t - grow, r: d.box.r + grow, b: d.box.b + grow };
  }

  // Bottom to top: larger first; ties by position so the order is stable.
  drafts.sort(
    (a, b) =>
      area(b.box) - area(a.box) ||
      a.box.t - b.box.t ||
      a.box.l - b.box.l ||
      (a.groupId < b.groupId ? -1 : a.groupId > b.groupId ? 1 : 0),
  );

  const counters = new Map<string, number>();
  const positional = [...drafts].sort((a, b) => a.groupId.localeCompare(b.groupId) || a.box.l - b.box.l || a.box.t - b.box.t);
  const keys = new Map<Draft, string>();
  for (const d of positional) {
    const n = (counters.get(d.groupId) ?? 0) + 1;
    counters.set(d.groupId, n);
    keys.set(d, `${d.groupId}:${n}`);
  }

  return drafts.map((d) => ({
    key: keys.get(d)!,
    groupId: d.groupId,
    x: d.box.l,
    y: d.box.t,
    width: d.box.r - d.box.l,
    height: d.box.b - d.box.t,
    memberIds: d.memberIds,
    groupMemberCount: d.groupMemberCount,
    label: d.label,
    level: d.level,
  }));
}

export interface ChipSize {
  width: number;
  height: number;
}

export interface ChipPlacement {
  key: string;
  x: number;
  y: number;
}

/**
 * Where each frame's label chip goes. Chips start at the frame's top-left
 * (straddling the top edge) and are laid out in frame order; a chip that would
 * overlap one already placed moves right along its frame's top edge, and if it
 * would run past the frame's right edge it goes back to the left and up one
 * chip height. So every group's chip stays visible, even when pieces of
 * different groups share a corner.
 */
export function placeChips(
  frames: readonly GroupFrame[],
  sizeOf: (frame: GroupFrame) => ChipSize,
  { inset = 12, gap = 4 }: { inset?: number; gap?: number } = {},
): ChipPlacement[] {
  const placed: Array<{ x: number; y: number; width: number; height: number }> = [];
  return frames.map((f) => {
    const { width, height } = sizeOf(f);
    const left = f.x + inset;
    const right = f.x + f.width - inset;
    let x = left;
    let y = f.y - height / 2;
    for (let guard = 0; guard < 100; guard++) {
      const hit = placed.find(
        (p) => x < p.x + p.width + gap && p.x < x + width + gap && y < p.y + p.height + gap && p.y < y + height + gap,
      );
      if (!hit) break;
      x = hit.x + hit.width + gap;
      if (x + width > right) {
        x = left;
        y -= height + gap;
      }
    }
    placed.push({ x, y, width, height });
    return { key: f.key, x, y };
  });
}
