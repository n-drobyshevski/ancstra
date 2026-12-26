import { livingStatus } from '@ancstra/shared/living';
import dagre from '@dagrejs/dagre';
import { Position, type Node, type Edge } from '@xyflow/react';
import type {
  PersonListItem,
  TreeData,
} from '@ancstra/shared';
import { unlinkedUnconfirmed } from '@ancstra/shared/unconfirmed';
import {
  validateNoSelfRef,
  validateNoDuplicate,
  validateAcyclic,
} from '@/lib/graph/validate-connection';
import { layoutFamilies } from '@/components/tree/family-layout';
import { fanPoint, fanPolar, fanReach, type FanHub } from '@/lib/tree/fan-layout';
import type { ColorTone } from '@/lib/tree/coloring';
import type { ColoringStyle } from '@/lib/tree/view-prefs-storage';
import type { TreeTableFilters } from '@/lib/tree/search-params';
import { TREE_GROUP_COLORS, type TreeGroupColor } from '@ancstra/db/vocab';

const NODE_WIDTH = 240;
const NODE_HEIGHT = 70;
const PARTNER_GAP = 40;

const COMPACT_NODE_WIDTH = 120;
const COMPACT_NODE_HEIGHT = 64;
const COMPACT_PARTNER_GAP = 16;
// Horizontal gap between non-partner cards, and vertical gap between
// generations. Compact is the phone layout, so it packs much tighter than
// wide: about as much space between cards as a card is tall.
const NODESEP = 80;
const COMPACT_NODESEP = 24;
const RANKSEP = 120;
const COMPACT_RANKSEP = 56;

export type NodeStyle = 'wide' | 'compact';

/** Toggleable layout behaviors. Defaults match the user-preferences DB
 * defaults: genealogical ordering ON. Off restores legacy insertion-order
 * behavior; the existing `orderByMotherLeft` partner-pair swap still runs
 * unconditionally because it's a single-pair guarantee, not a layout policy. */
export interface LayoutOpts {
  genealogicalOrdering?: boolean;
}

const DEFAULT_LAYOUT_OPTS: Required<LayoutOpts> = {
  genealogicalOrdering: true,
};

export interface PersonNodeData extends PersonListItem {
  label: string;
  /** Unconfirmed, and no family link leads to anyone confirmed. Hidden unless
   *  asked for, and laid out in a block of their own below the tree. */
  unlinked?: boolean;
  qualityScore?: number;
  missingFields?: string[];
  showGaps?: boolean;
  nodeStyle?: NodeStyle;
  showDates?: boolean;
  showLivingIndicator?: boolean;
  showCitations?: boolean;
  coloringTone?: ColorTone;
  coloringStyle?: ColoringStyle;
  /** Surname-branch highlight state for this node, set by the canvas when
   *  the surname highlight is active. `undefined` = feature is off OR
   *  this node should render exactly like baseline (used for matches in
   *  fadeOut mode and for all nodes when no highlight is active).
   *  - `'match'`: in overlay/replace mode, render the accent ring (overlay)
   *    or have coloringTone overridden (replace).
   *  - `'nonmatch'`: in overlay/replace mode, render dim (opacity 0.3,
   *    click-blocked) — same path that filter mismatches use.
   *  - `'fadeNonmatch'`: in fadeOut mode, render desaturated and softly
   *    faded (grayscale + opacity 0.5) but keep pointer-events. */
  surnameHighlight?: 'match' | 'nonmatch' | 'fadeNonmatch';
  /** Active research thread overlay state for this node. `undefined` = no
   *  active thread or overlay disabled.
   *  - `'highlighted'`: thread has touched this person — render an accent
   *    ring so the user can find them at a glance.
   *  - `'dimmed'`: thread is active but did NOT touch this person — soft
   *    opacity to push them visually behind the journey. Clicks preserved. */
  threadOverlay?: 'highlighted' | 'dimmed';
  /** The user's chosen home person ("you are here"). */
  isHome?: boolean;
  [key: string]: unknown;
}

/** Extract a numeric year-month-day key from a (possibly fuzzy) ISO date string.
 * Returns Infinity for null / unparseable values so undated rows sort to the end.
 * Strict ISO ("1880-03-12", "1880") parses; "about 1880" falls back to first
 * 4-digit year occurrence. */
/** The "parents unknown" marker that sits above siblings with no known parents. */
export const UNKNOWN_PARENTS_WIDTH = 160;
export const UNKNOWN_PARENTS_HEIGHT = 24;
/** Distance from the marker to the topmost sibling; the bar runs halfway. */
export const UNKNOWN_PARENTS_GAP = 28;

/** Id of the marker for a family, used as the source of its `sibling` edges.
 *  The marker is not in the node list: `unknownParentsNodes` derives it. */
export const unknownParentsId = (familyId: string) => `unknown-parents-${familyId}`;

function parseYearForSort(birthDate: string | null | undefined): number {
  if (!birthDate) return Number.POSITIVE_INFINITY;
  const t = Date.parse(birthDate);
  if (!Number.isNaN(t)) return t;
  const m = birthDate.match(/(\d{4})/);
  if (m) {
    // Treat "about 1880" as Jan 1 1880 for ordering purposes only.
    const yr = Number.parseInt(m[1], 10);
    return Date.UTC(yr, 0, 1);
  }
  return Number.POSITIVE_INFINITY;
}

/** Compare two child-link entries for stable left-to-right sibling order:
 * birthDate asc → childOrder asc → original array index. */
function compareChildLinks(
  a: { birthKey: number; childOrder: number; idx: number },
  b: { birthKey: number; childOrder: number; idx: number },
): number {
  if (a.birthKey !== b.birthKey) return a.birthKey - b.birthKey;
  if (a.childOrder !== b.childOrder) return a.childOrder - b.childOrder;
  return a.idx - b.idx;
}

/** F before M before U. Stable for identical sex. */
function sexRank(sex: 'M' | 'F' | 'U' | undefined): number {
  if (sex === 'F') return 0;
  if (sex === 'M') return 2;
  return 1;
}

export function treeDataToFlow(
  data: TreeData,
  opts?: LayoutOpts,
): {
  nodes: Node[];
  edges: Edge[];
} {
  const { persons, families, childLinks } = data;
  const { genealogicalOrdering } = { ...DEFAULT_LAYOUT_OPTS, ...opts };
  const personMap = new Map(persons.map((p) => [p.id, p]));
  const unlinked = unlinkedUnconfirmed(data);
  // The fan bends the lines of the tree around its hub. People below it are in
  // rows, so their lines stay as they are.
  const flat = (id: string) => (unlinked.has(id) ? { flat: true } : {});

  const nodes: Node[] = persons.map((p) => ({
    id: p.id,
    type: 'person',
    position: { x: 0, y: 0 },
    data: {
      ...p,
      label: `${p.givenName} ${p.surname}`,
      ...(unlinked.has(p.id) ? { unlinked: true } : {}),
    } satisfies PersonNodeData,
  }));

  const edges: Edge[] = [];

  // Partner edges (horizontal between spouses)
  for (const fam of families) {
    if (fam.partner1Id && fam.partner2Id) {
      let source = fam.partner1Id;
      let target = fam.partner2Id;
      if (genealogicalOrdering) {
        const p1 = personMap.get(fam.partner1Id);
        const p2 = personMap.get(fam.partner2Id);
        if (p1 && p2 && sexRank(p2.sex) < sexRank(p1.sex)) {
          source = fam.partner2Id;
          target = fam.partner1Id;
        }
      }
      edges.push({
        id: `partner-${fam.id}`,
        type: 'partner',
        source,
        target,
        sourceHandle: 'right',
        targetHandle: 'left',
        data: {
          familyId: fam.id,
          relationshipType: fam.relationshipType,
          validationStatus: fam.validationStatus,
          ...flat(source),
        },
      });
    }
  }

  // Parent-child edges. With genealogical ordering on: group by family, sort
  // siblings eldest-first, and emit mother→child before father→child.
  const orderedLinks = genealogicalOrdering
    ? sortChildLinksForEmission(childLinks, personMap)
    : childLinks;

  const visibleChildCount = new Map<string, number>();
  for (const cl of childLinks) {
    if (!personMap.has(cl.personId)) continue;
    visibleChildCount.set(cl.familyId, (visibleChildCount.get(cl.familyId) ?? 0) + 1);
  }

  for (const cl of orderedLinks) {
    const family = families.find((f) => f.id === cl.familyId);
    if (!family) continue;

    const p1 = family.partner1Id;
    const p2 = family.partner2Id;
    let parentIds: (string | null | undefined)[] = [p1, p2];

    if (genealogicalOrdering && p1 && p2) {
      // Mother-edge first → seeds Dagre's barycenter toward mother-left.
      const persons1 = personMap.get(p1);
      const persons2 = personMap.get(p2);
      if (persons1 && persons2 && sexRank(persons2.sex) < sexRank(persons1.sex)) {
        parentIds = [p2, p1];
      }
    }

    // Legacy semantics: when both partners exist, the canonical edge is from
    // partner1 only — partner-pair tightening collapses the pair to share the
    // child position. When only partner2 exists, emit from partner2.
    // We preserve that behavior here: only emit ONE parent→child edge per
    // child unless this is a single-parent family.
    const hasPartner1 = !!p1 && personMap.has(p1);
    const hasPartner2 = !!p2 && personMap.has(p2);
    const childExists = personMap.has(cl.personId);
    if (!childExists) continue;

    let primaryParent: string | undefined;
    if (genealogicalOrdering && hasPartner1 && hasPartner2) {
      primaryParent = parentIds[0] as string;
    } else if (hasPartner1) {
      primaryParent = p1!;
    } else if (hasPartner2) {
      primaryParent = p2!;
    }
    if (!primaryParent) {
      // No parent to draw from: connect the siblings to each other instead.
      if (visibleChildCount.get(cl.familyId)! > 1) {
        edges.push({
          id: `sib-${cl.familyId}-${cl.personId}`,
          type: 'sibling',
          source: unknownParentsId(cl.familyId),
          target: cl.personId,
          data: { validationStatus: cl.validationStatus, familyId: cl.familyId, ...flat(cl.personId) },
        });
      }
      continue;
    }

    // The other partner of a two-parent family. The edge renderer uses it to
    // drop the line from the couple's partner line instead of from one parent.
    let coParentId: string | undefined;
    if (hasPartner1 && hasPartner2) {
      coParentId = primaryParent === p1 ? p2! : p1!;
    }

    edges.push({
      id: `pc-${primaryParent}-${cl.personId}`,
      type: 'parentChild',
      source: primaryParent,
      target: cl.personId,
      data: {
        validationStatus: cl.validationStatus,
        familyId: cl.familyId,
        ...(coParentId ? { coParentId } : {}),
        ...flat(cl.personId),
      },
    });
  }

  return { nodes, edges };
}

/** Stable global re-order of childLinks: group by familyId, sort each group
 * by birth date ASC (then childOrder, then original idx), preserve family
 * encounter order across groups. */
function sortChildLinksForEmission(
  childLinks: TreeData['childLinks'],
  personMap: Map<string, PersonListItem>,
): TreeData['childLinks'] {
  type Entry = {
    cl: TreeData['childLinks'][number];
    sortKey: { birthKey: number; childOrder: number; idx: number };
  };
  const groups = new Map<string, Entry[]>();
  const familyOrder: string[] = [];
  childLinks.forEach((cl, idx) => {
    if (!groups.has(cl.familyId)) {
      groups.set(cl.familyId, []);
      familyOrder.push(cl.familyId);
    }
    const person = personMap.get(cl.personId);
    groups.get(cl.familyId)!.push({
      cl,
      sortKey: {
        birthKey: parseYearForSort(person?.birthDate),
        childOrder: cl.childOrder ?? Number.POSITIVE_INFINITY,
        idx,
      },
    });
  });

  const out: TreeData['childLinks'] = [];
  for (const famId of familyOrder) {
    const group = groups.get(famId)!;
    group.sort((a, b) => compareChildLinks(a.sortKey, b.sortKey));
    for (const g of group) out.push(g.cl);
  }
  return out;
}

/** Order a pair so female is left, male is right. Falls back to original order. */
function orderByMotherLeft(a: Node, b: Node): { left: Node; right: Node } {
  const aSex = (a.data as PersonNodeData).sex;
  const bSex = (b.data as PersonNodeData).sex;
  if (aSex === 'M' && bSex === 'F') return { left: b, right: a };
  return { left: a, right: b };
}

function pairKey(a: string, b: string): string {
  return [a, b].sort().join(':');
}

/** Returns the set of unordered pair keys (`[a, b].sort().join(':')`) for every
 * partner pair in the graph: explicit partner edges + parents sharing a child. */
function collectPartnerPairKeys(edges: Edge[], nodeIds: Set<string>): Set<string> {
  const keys = new Set<string>();

  for (const e of edges) {
    if (e.type === 'partner' && nodeIds.has(e.source) && nodeIds.has(e.target)) {
      keys.add(pairKey(e.source, e.target));
    }
  }

  const parentsByChild = new Map<string, string[]>();
  for (const e of edges) {
    if (e.type === 'parentChild') {
      const list = parentsByChild.get(e.target) ?? [];
      list.push(e.source);
      parentsByChild.set(e.target, list);
    }
  }
  for (const parents of parentsByChild.values()) {
    if (parents.length === 2 && nodeIds.has(parents[0]) && nodeIds.has(parents[1])) {
      keys.add(pairKey(parents[0], parents[1]));
    }
  }

  return keys;
}

export function applyDagreLayout(
  nodes: Node[],
  edges: Edge[],
  nodeHeight?: number,
  nodeStyle: NodeStyle = 'wide',
  opts?: LayoutOpts,
): Node[] {
  if (nodes.length === 0) return nodes;

  // People not known to belong to the family go below everyone else, whether
  // or not they are shown: the tree then has no holes while they are hidden,
  // and doesn't move when they come back.
  const isAside = (n: Node) => (n.data as Partial<PersonNodeData>).unlinked === true;
  const aside = nodes.filter(isAside);
  if (aside.length > 0 && aside.length < nodes.length) {
    const lay = (part: Node[]) => {
      const ids = new Set(part.map((n) => n.id));
      return applyDagreLayout(part, edges.filter((e) => ids.has(e.target)), nodeHeight, nodeStyle, opts);
    };
    const main = lay(nodes.filter((n) => !isAside(n)));
    const laid = new Map([...main, ...placeBelow(main, lay(aside), nodeStyle)].map((n) => [n.id, n]));
    return nodes.map((n) => laid.get(n.id)!);
  }

  // Siblings without known parents are laid out as if they had one, so they
  // stay together on one row with room above for their marker.
  const siblingEdges = edges.filter((e) => e.type === 'sibling');
  if (siblingEdges.length > 0) {
    const standIns = new Set(siblingEdges.map((e) => e.source));
    return applyDagreLayout(
      [...nodes, ...[...standIns].map((id) => ({ id, type: 'unknownParents', position: { x: 0, y: 0 }, data: {} }))],
      edges.map((e) => (e.type === 'sibling' ? { ...e, type: 'parentChild' } : e)),
      nodeHeight,
      nodeStyle,
      opts,
    ).filter((n) => !standIns.has(n.id));
  }

  const { genealogicalOrdering } = { ...DEFAULT_LAYOUT_OPTS, ...opts };

  const isCompact = nodeStyle === 'compact';
  const width = isCompact ? COMPACT_NODE_WIDTH : NODE_WIDTH;
  const height = nodeHeight ?? (isCompact ? COMPACT_NODE_HEIGHT : NODE_HEIGHT);
  const partnerGap = isCompact ? COMPACT_PARTNER_GAP : PARTNER_GAP;
  const nodesep = isCompact ? COMPACT_NODESEP : NODESEP;
  const ranksep = isCompact ? COMPACT_RANKSEP : RANKSEP;

  // Genealogical ordering lays the tree out by couples and families; see
  // family-layout.ts. Dagre lays out single people and has no notion of a
  // couple, so on large trees it split couples across the canvas.
  if (genealogicalOrdering) {
    return layoutFamilies(nodes, edges, { width, height, partnerGap, nodesep, ranksep });
  }

  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({
    rankdir: 'TB',
    ranksep,
    nodesep,
    marginx: 40,
    marginy: 40,
  });

  for (const node of nodes) {
    g.setNode(node.id, { width, height });
  }
  for (const edge of edges) {
    if (edge.type === 'parentChild') g.setEdge(edge.source, edge.target);
  }

  dagre.layout(g);

  const positioned: Node[] = nodes.map((node) => {
    const pos = g.node(node.id);
    return {
      ...node,
      position: { x: pos.x - width / 2, y: pos.y - height / 2 },
    };
  });

  // Toggle off: position each pair side-by-side (mother left, father right).
  // Uses the shared partner-pair detection helper so this list stays in sync
  // with `relaxOverlapsByRank`.
  const nodeIdSet = new Set(positioned.map((n) => n.id));
  const partnerKeys = collectPartnerPairKeys(edges, nodeIdSet);
  const byId = new Map(positioned.map((n) => [n.id, n] as const));
  for (const key of partnerKeys) {
    const [aId, bId] = key.split(':');
    const a = byId.get(aId);
    const b = byId.get(bId);
    if (!a || !b) continue;
    const { left, right } = orderByMotherLeft(a, b);
    const midX = (left.position.x + right.position.x) / 2;
    const midY = (left.position.y + right.position.y) / 2;
    left.position = { x: midX - (width + partnerGap) / 2, y: midY };
    right.position = { x: midX + (width + partnerGap) / 2, y: midY };
  }

  return positioned;
}

/** Moves the cards of `part` under those of `above`, centred, with a clear gap. */
export function placeBelow(above: Node[], part: Node[], nodeStyle: NodeStyle): Node[] {
  if (above.length === 0 || part.length === 0) return part;
  const { width, height } = cardSpacing(nodeStyle);
  const box = (ns: Node[]) => ns.reduce(
    (b, n) => ({
      left: Math.min(b.left, n.position.x),
      right: Math.max(b.right, n.position.x + width),
      top: Math.min(b.top, n.position.y),
      bottom: Math.max(b.bottom, n.position.y + height),
    }),
    { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity },
  );
  const a = box(above);
  const p = box(part);
  const dx = Math.round((a.left + a.right - p.left - p.right) / 2);
  const dy = a.bottom + height * 3 - p.top;
  return part.map((n) => ({ ...n, position: { x: n.position.x + dx, y: n.position.y + dy } }));
}

/** An unconfirmed person without a link to the family. */
export const isUnlinkedNode = (n: Node) => (n.data as Partial<PersonNodeData>).unlinked === true;

/**
 * Auto layout for the unlinked people only: their cards as `laid` has them,
 * below the family as it stands now. The family's cards are not in the result.
 */
export function arrangeUnlinked(laid: Node[], shown: Node[], nodeStyle: NodeStyle): Node[] {
  const family = shown.filter((n) => n.type === 'person' && !isUnlinkedNode(n));
  return placeBelow(family, laid.filter(isUnlinkedNode), nodeStyle);
}

/**
 * Per-rank linear relaxation that nudges overlapping nodes apart on the X axis.
 *
 * Use case: when the user switches node-style mode (compact ↔ wide), CSS card
 * width changes (120 ↔ 240 px) but Dagre layout is not recomputed — sibling
 * cards positioned for the old width can overlap. This function does a single
 * left-to-right pass per rank, pushing only nodes that actually conflict (and
 * cascading later siblings to preserve relative order). It is a no-op when no
 * overlaps exist.
 *
 * Y is grouped with a small tolerance so manually-dragged nodes that drifted
 * a few pixels off rank still get treated as same-generation.
 *
 * Pure: returns a new `Node[]`; does not mutate input.
 */
export function relaxOverlapsByRank(
  nodes: Node[],
  edges: Edge[],
  nodeStyle: NodeStyle,
): Node[] {
  if (nodes.length === 0) return nodes;

  const isCompact = nodeStyle === 'compact';
  const width = isCompact ? COMPACT_NODE_WIDTH : NODE_WIDTH;
  const partnerGap = isCompact ? COMPACT_PARTNER_GAP : PARTNER_GAP;
  const minHorizontalGap = isCompact ? COMPACT_NODESEP : NODESEP; // matches Dagre's `nodesep`

  const Y_TOLERANCE = 5;

  // Only consider person nodes for relaxation. Drafts/pending nodes are
  // user-driven placements and should stay where the user put them.
  const personNodes = nodes.filter((n) => n.type === 'person');
  if (personNodes.length === 0) return nodes;

  const nodeIdSet = new Set(personNodes.map((n) => n.id));
  const partnerKeys = collectPartnerPairKeys(edges, nodeIdSet);

  // Group by rank. We anchor each new rank to the first node we encounter in
  // sort order, then absorb anything within Y_TOLERANCE of that anchor.
  const sortedByY = [...personNodes].sort((a, b) => a.position.y - b.position.y);
  const ranks: Node[][] = [];
  let currentRank: Node[] = [];
  let anchorY = Number.NEGATIVE_INFINITY;
  for (const n of sortedByY) {
    if (currentRank.length === 0 || Math.abs(n.position.y - anchorY) <= Y_TOLERANCE) {
      if (currentRank.length === 0) anchorY = n.position.y;
      currentRank.push(n);
    } else {
      ranks.push(currentRank);
      currentRank = [n];
      anchorY = n.position.y;
    }
  }
  if (currentRank.length > 0) ranks.push(currentRank);

  // Build a map of node id → next-position. Start with original positions and
  // update only the IDs we move; everything else is preserved.
  const nextX = new Map<string, number>();
  for (const n of personNodes) nextX.set(n.id, n.position.x);

  for (const rank of ranks) {
    const sorted = [...rank].sort(
      (a, b) => (nextX.get(a.id)! - nextX.get(b.id)!),
    );
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      const isPair = partnerKeys.has(pairKey(prev.id, curr.id));
      const gap = isPair ? partnerGap : minHorizontalGap;
      const requiredX = nextX.get(prev.id)! + width + gap;
      const currX = nextX.get(curr.id)!;
      if (currX < requiredX) {
        const deficit = requiredX - currX;
        // Push curr and all subsequent siblings in this rank by deficit so
        // their relative ordering is preserved.
        for (let j = i; j < sorted.length; j += 1) {
          const id = sorted[j].id;
          nextX.set(id, nextX.get(id)! + deficit);
        }
      }
    }
  }

  return nodes.map((n) => {
    if (n.type !== 'person') return n;
    const x = nextX.get(n.id);
    if (x === undefined || x === n.position.x) return n;
    return { ...n, position: { x, y: n.position.y } };
  });
}

/**
 * Per-rank linear tightening that pulls oversized horizontal gaps closed.
 *
 * The inverse of `relaxOverlapsByRank`: it acts only when the gap between
 * adjacent siblings exceeds the expected gap for the active node-style
 * mode. Use case: switching wide→compact shrinks each card from 240→120 px,
 * which leaves ~120 px of dead space between adjacent siblings; this pass
 * pulls them back together.
 *
 * Each rank is anchored to its ORIGINAL CENTER (not its leftmost node) so
 * the canvas doesn't drift left as content compresses — the rank collapses
 * symmetrically inward.
 *
 * Composition: in the canvas's mode-switch handler, run `relaxOverlapsByRank`
 * first (push apart on enlarge), then this (pull closer on shrink). Each
 * one is a no-op in the direction the other handles, so applying both
 * always yields exact `width + nodesep` (or `width + partnerGap` for
 * partner pairs) spacing per adjacent pair.
 *
 * Pure: returns a new `Node[]`; does not mutate input.
 */
export function tightenRankSpacing(
  nodes: Node[],
  edges: Edge[],
  nodeStyle: NodeStyle,
): Node[] {
  if (nodes.length === 0) return nodes;

  const isCompact = nodeStyle === 'compact';
  const width = isCompact ? COMPACT_NODE_WIDTH : NODE_WIDTH;
  const partnerGap = isCompact ? COMPACT_PARTNER_GAP : PARTNER_GAP;
  const expectedSiblingGap = isCompact ? COMPACT_NODESEP : NODESEP; // matches Dagre's `nodesep`

  const Y_TOLERANCE = 5;

  const personNodes = nodes.filter((n) => n.type === 'person');
  if (personNodes.length === 0) return nodes;

  const nodeIdSet = new Set(personNodes.map((n) => n.id));
  const partnerKeys = collectPartnerPairKeys(edges, nodeIdSet);

  // Group by rank (same logic as relaxOverlapsByRank).
  const sortedByY = [...personNodes].sort(
    (a, b) => a.position.y - b.position.y,
  );
  const ranks: Node[][] = [];
  let currentRank: Node[] = [];
  let anchorY = Number.NEGATIVE_INFINITY;
  for (const n of sortedByY) {
    if (currentRank.length === 0 || Math.abs(n.position.y - anchorY) <= Y_TOLERANCE) {
      if (currentRank.length === 0) anchorY = n.position.y;
      currentRank.push(n);
    } else {
      ranks.push(currentRank);
      currentRank = [n];
      anchorY = n.position.y;
    }
  }
  if (currentRank.length > 0) ranks.push(currentRank);

  const nextX = new Map<string, number>();
  for (const n of personNodes) nextX.set(n.id, n.position.x);

  for (const rank of ranks) {
    if (rank.length <= 1) continue;

    const sorted = [...rank].sort(
      (a, b) => nextX.get(a.id)! - nextX.get(b.id)!,
    );

    // Remember the original center so we can preserve it after tightening.
    const origLeftmostX = nextX.get(sorted[0].id)!;
    const origRightmostX = nextX.get(sorted[sorted.length - 1].id)!;
    const origCenter = (origLeftmostX + origRightmostX) / 2;

    // Pass 1: pull excess gaps closed (anchored at the leftmost node).
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      const isPair = partnerKeys.has(pairKey(prev.id, curr.id));
      const expectedGap = isPair ? partnerGap : expectedSiblingGap;
      const expectedX = nextX.get(prev.id)! + width + expectedGap;
      const currX = nextX.get(curr.id)!;
      if (currX > expectedX) {
        const excess = currX - expectedX;
        for (let j = i; j < sorted.length; j += 1) {
          const id = sorted[j].id;
          nextX.set(id, nextX.get(id)! - excess);
        }
      }
    }

    // Pass 2: re-center the rank around its original center so the canvas
    // doesn't drift leftward as content compresses.
    const newRightmostX = nextX.get(sorted[sorted.length - 1].id)!;
    const newCenter = (origLeftmostX + newRightmostX) / 2;
    const shift = origCenter - newCenter;
    if (shift !== 0) {
      for (const node of sorted) {
        nextX.set(node.id, nextX.get(node.id)! + shift);
      }
    }
  }

  return nodes.map((n) => {
    if (n.type !== 'person') return n;
    const x = nextX.get(n.id);
    if (x === undefined || x === n.position.x) return n;
    return { ...n, position: { x, y: n.position.y } };
  });
}

/**
 * Uniformly scales every person-node X around the global centroid by the
 * ratio of expected sibling strides between modes. Use case: mode switch
 * needs to preserve every pairwise relative position so a parent stays
 * vertically aligned with its child, a singleton ancestor (placed via
 * STEP D in `applyDagreLayout`) stays directly above its descendant, and
 * any user drag carries through proportionally.
 *
 * Why this beats a per-rank tighten/relax pass: per-rank passes anchor at
 * each rank's own center, so a rank with N nodes shrinks differently than
 * a rank with M nodes — and a rank with a single node doesn't shrink at
 * all. The result is cross-rank misalignment (e.g. a paternal grandfather
 * "stranded" above where his son USED to be). A single global pivot moves
 * everyone by the same proportional shift.
 *
 * Stride ratios for the two adjacency types are slightly different
 * (compact/wide siblings = 170/320 ≈ 0.531, partner pairs = 144/280 ≈
 * 0.514), so post-scale partner gaps land within ~9px of ideal. Compose
 * with `relaxOverlapsByRank` to push apart any pair that scaled too tight
 * (compact→wide direction); the wide→compact direction leaves pair gaps
 * ~5px wider than ideal, which is visually imperceptible.
 *
 * Pure: returns a new Node[]; does not mutate input.
 */
export function rescaleSpacingByMode(
  nodes: Node[],
  fromStyle: NodeStyle,
  toStyle: NodeStyle,
): Node[] {
  if (fromStyle === toStyle || nodes.length === 0) return nodes;
  const personNodes = nodes.filter((n) => n.type === 'person');
  if (personNodes.length === 0) return nodes;

  const stride = (s: NodeStyle): number =>
    (s === 'compact' ? COMPACT_NODE_WIDTH : NODE_WIDTH) +
    (s === 'compact' ? COMPACT_NODESEP : NODESEP);
  const factor = stride(toStyle) / stride(fromStyle);

  // Pivot: centroid of all person X positions. Robust to outliers via the
  // mean (single dragged-far node skews by 1/N which is fine for typical
  // tree sizes; if this ever becomes a problem switch to median).
  const xs = personNodes.map((n) => n.position.x);
  const pivot = xs.reduce((a, b) => a + b, 0) / xs.length;

  return nodes.map((n) => {
    if (n.type !== 'person') return n;
    const newX = pivot + (n.position.x - pivot) * factor;
    return { ...n, position: { x: newX, y: n.position.y } };
  });
}

export function applyPositionMap(
  nodes: Node[],
  positions: Record<string, { x: number; y: number }>,
): Node[] {
  return nodes.map((node) => {
    const stored = positions[node.id];
    if (stored) return { ...node, position: stored };
    return node;
  });
}

export function extractPositions(
  nodes: Node[],
): Record<string, { x: number; y: number }> {
  const positions: Record<string, { x: number; y: number }> = {};
  for (const n of nodes) {
    // Drafts are unsaved cards with temporary ids: not part of a layout.
    if (n.type === 'draftPerson' || n.type === 'draftFactsheet') continue;
    positions[n.id] = { x: n.position.x, y: n.position.y };
  }
  return positions;
}

export interface LayoutDataV2 {
  positions: Record<string, { x: number; y: number }>;
  /** Card size the positions are spaced for. Missing in layouts saved before it was kept here. */
  nodeStyle?: NodeStyle;
  /** Hub of the rings when the layout is arranged as a fan. */
  fan?: { cx: number; cy: number };
  /** Card colours someone chose, by person id. */
  colors?: CardColors;
}

export type CardColors = Record<string, TreeGroupColor>;

const isColor = (v: unknown): v is TreeGroupColor => (TREE_GROUP_COLORS as readonly unknown[]).includes(v);

function readColors(raw: unknown): CardColors | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const colors = Object.entries(raw).filter((e): e is [string, TreeGroupColor] => isColor(e[1]));
  return colors.length > 0 ? Object.fromEntries(colors) : undefined;
}

function readFan(raw: unknown): LayoutDataV2['fan'] {
  if (!raw || typeof raw !== 'object') return undefined;
  const { cx, cy } = raw as { cx?: unknown; cy?: unknown };
  return typeof cx === 'number' && typeof cy === 'number' && Number.isFinite(cx) && Number.isFinite(cy)
    ? { cx, cy }
    : undefined;
}

/** Parse layoutData JSON — handles legacy flat positions and new v2 format */
export function parseLayoutData(json: string): LayoutDataV2 {
  const raw = JSON.parse(json);

  // New format: has a `positions` key that is an object of {x,y} values
  if (raw.positions && typeof raw.positions === 'object' && !Array.isArray(raw.positions)) {
    const fan = readFan(raw.fan);
    const colors = readColors(raw.colors);
    return {
      positions: raw.positions,
      nodeStyle: raw.nodeStyle === 'compact' || raw.nodeStyle === 'wide' ? raw.nodeStyle : undefined,
      ...(fan ? { fan } : {}),
      ...(colors ? { colors } : {}),
    };
  }

  // Legacy format: entire object is a positions record
  return { positions: raw };
}

/** Serialize a whole layout to JSON, to create one. Changes to an existing
 * layout are merged by the server instead (see lib/tree/merge-layout.ts).
 *
 * The card size belongs to the layout: positions are spaced for one size, and
 * the whole family opens the same layout. */
export function serializeLayoutData(
  positions: Record<string, { x: number; y: number }>,
  fan?: LayoutDataV2['fan'] | null,
  nodeStyle?: NodeStyle,
  colors: CardColors = {},
): string {
  const data: LayoutDataV2 = {
    positions,
    ...(fan ? { fan } : {}),
    ...(nodeStyle ? { nodeStyle } : {}),
    ...(Object.keys(colors).length > 0 ? { colors } : {}),
  };
  return JSON.stringify(data);
}

/** The edges after new tree data arrives: what the server sent plus links that
 *  are still being saved. Any other edge the server left out was removed. */
export function mergeServerEdges(server: Edge[], shown: Edge[]): Edge[] {
  return [...server, ...shown.filter((e) => e.data?.pending)];
}

/**
 * One marker node per group of two or more visible siblings whose parents are
 * unknown, centred above the group. Derived from where the siblings are on
 * every render, so it follows them and never gets into a saved layout.
 *
 * Some of them may have parents through another family (half-siblings). Those
 * come last in `siblingIds`, and the marker moves to a gap between two cards so
 * that it does not cover the line to a known parent.
 *
 * In the fan (`hub` set) "above" is towards the hub.
 */
export function unknownParentsNodes(nodes: Node[], edges: Edge[], hub?: FanHub | null): Node[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const groups = new Map<string, { familyId: string; siblings: Node[] }>();
  for (const e of edges) {
    if (e.type !== 'sibling') continue;
    const sibling = byId.get(e.target);
    if (!sibling || sibling.hidden) continue;
    const group = groups.get(e.source) ?? { familyId: e.data?.familyId as string, siblings: [] };
    group.siblings.push(sibling);
    groups.set(e.source, group);
  }

  const hasParent = new Set(edges.filter((e) => e.type === 'parentChild').map((e) => e.target));

  return [...groups].filter(([, g]) => g.siblings.length > 1).map(([id, group]) => {
    const { familyId } = group;
    const siblings = [...group.siblings].sort((a, b) => Number(hasParent.has(a.id)) - Number(hasParent.has(b.id)));
    const someParentsKnown = siblings.some((n) => hasParent.has(n.id));
    const centers = siblings.map((n) => n.position.x + (
      n.measured?.width ?? ((n.data as PersonNodeData).nodeStyle === 'compact' ? COMPACT_NODE_WIDTH : NODE_WIDTH)
    ) / 2).sort((a, b) => a - b);
    const middle = Math.floor(centers.length / 2);
    const centerX = someParentsKnown
      ? (centers[middle - 1] + centers[middle]) / 2
      : (centers[0] + centers[centers.length - 1]) / 2;
    const size = { width: UNKNOWN_PARENTS_WIDTH, height: UNKNOWN_PARENTS_HEIGHT };
    let position = {
      x: centerX - size.width / 2,
      y: Math.min(...siblings.map((n) => n.position.y)) - UNKNOWN_PARENTS_GAP - size.height,
    };
    if (hub && !siblings.every((n) => (n.data as PersonNodeData).unlinked)) {
      // The bar is an arc here and the marker sits on it, so both must stay
      // clear of the cards, which reach further inward at the fan's sides.
      const polar = siblings.map((n) => {
        const width = n.measured?.width ?? NODE_WIDTH;
        const height = n.measured?.height ?? NODE_HEIGHT;
        const at = fanPolar(hub, { x: n.position.x + width / 2, y: n.position.y + height / 2 });
        return { a: at.a, inner: at.r - fanReach(at.a, { width, height }) };
      });
      const angles = polar.map((p) => p.a);
      const angle = (Math.min(...angles) + Math.max(...angles)) / 2;
      const ring = Math.min(...polar.map((p) => p.inner)) - fanReach(angle, size) - UNKNOWN_PARENTS_GAP / 2;
      const p = fanPoint(hub, Math.max(0, ring), angle);
      position = { x: p.x - size.width / 2, y: p.y - size.height / 2 };
    }
    return {
      id,
      type: 'unknownParents',
      position,
      data: {
        familyId,
        siblingIds: siblings.map((n) => n.id),
        names: siblings.map((n) => (n.data as PersonNodeData).givenName),
        someParentsKnown,
        dimmed: siblings.every((n) => (n.data as PersonNodeData).dimmed),
      },
      ...size,
      // The size is fixed, so edges need not wait for React Flow to measure it.
      measured: size,
      handles: [{ type: 'source', position: 'bottom', x: size.width / 2, y: size.height, width: 1, height: 1 }],
      draggable: false,
      selectable: false,
      focusable: false,
      connectable: false,
      deletable: false,
    } as Node;
  });
}

export function validateConnection(
  treeData: TreeData,
  sourceId: string,
  targetId: string,
  type: 'spouse' | 'parentChild'
): { valid: boolean; error?: string } {
  if (validateNoSelfRef(sourceId, targetId)) {
    return { valid: false, error: 'Cannot connect a person to themselves' };
  }

  const { families, childLinks } = treeData;

  if (type === 'spouse') {
    const dup = validateNoDuplicate(
      sourceId,
      targetId,
      'spouse',
      families,
      (f) => ({
        from: f.partner1Id ?? '',
        to: f.partner2Id ?? '',
        type: 'spouse',
        symmetric: true,
      }),
    );
    if (dup) return { valid: false, error: 'These persons are already spouses' };
  }

  if (type === 'parentChild') {
    for (const cl of childLinks) {
      const fam = families.find((f) => f.id === cl.familyId);
      if (!fam) continue;
      if ((fam.partner1Id === sourceId || fam.partner2Id === sourceId) && cl.personId === targetId) {
        return { valid: false, error: 'This parent-child relationship already exists' };
      }
    }

    // A child has at most two parents. The server enforces this too (409);
    // checking here avoids a round-trip and a flicker of the pending edge.
    const parents = new Set<string>();
    for (const cl of childLinks) {
      if (cl.personId !== targetId) continue;
      const fam = families.find((f) => f.id === cl.familyId);
      if (fam?.partner1Id) parents.add(fam.partner1Id);
      if (fam?.partner2Id) parents.add(fam.partner2Id);
    }
    if (parents.size >= 2 && !parents.has(sourceId)) {
      return { valid: false, error: 'This person already has two parents' };
    }

    // Build parent → child adjacency from existing child links so that a
    // proposed source → target edge creates a cycle iff `source` is already
    // a descendant of `target`.
    const adjacency = new Map<string, Set<string>>();
    for (const cl of childLinks) {
      const fam = families.find((f) => f.id === cl.familyId);
      if (!fam) continue;
      for (const parentId of [fam.partner1Id, fam.partner2Id]) {
        if (!parentId) continue;
        let bucket = adjacency.get(parentId);
        if (!bucket) {
          bucket = new Set();
          adjacency.set(parentId, bucket);
        }
        bucket.add(cl.personId);
      }
    }

    if (validateAcyclic(sourceId, targetId, adjacency, 'parentChild')) {
      return { valid: false, error: 'Cannot create circular relationship' };
    }
  }

  return { valid: true };
}

/** Legacy nested-boolean shape used by the toolbar's inline sex/living buttons
 *  and the mobile view bar. The canvas's dim pipeline uses CanvasFilterInput
 *  (the URL shape) directly — this type exists only as a UI-derivation helper
 *  for components that render per-key toggle states. Derive via
 *  `deriveLegacyFilterState(filters)`. */
export interface FilterState {
  sex: { M: boolean; F: boolean; U: boolean };
  living: { living: boolean; deceased: boolean; unknown: boolean };
}

export const DEFAULT_FILTERS: FilterState = {
  sex: { M: true, F: true, U: true },
  living: { living: true, deceased: true, unknown: true },
};

/** Subset of TreeTableFilters that the canvas evaluates locally to set the
 *  `dimmed` flag on person nodes. Topology is excluded — it's already handled
 *  via xyflow's `hidden` prop in the canvas's decoration pass.
 *
 *  Empty arrays / `null` / default literals all mean "no constraint" so the
 *  predicate short-circuits to PASS in those cases. Undated and missing-
 *  field nodes also pass year/place/completeness predicates rather than
 *  being punished for incomplete data. */
export type CanvasFilterInput = Pick<
  TreeTableFilters,
  | 'q'
  | 'sex'
  | 'living'
  | 'validation'
  | 'bornFrom'
  | 'bornTo'
  | 'diedFrom'
  | 'diedTo'
  | 'place'
  | 'placeScope'
  | 'citations'
  | 'hasProposals'
  | 'complGte'
>;

/** Derive the toolbar/MobileViewBar's nested-boolean view from the URL filter
 *  arrays. Empty sex/living arrays mean "all selected" (no filter active). */
export function deriveLegacyFilterState(
  filters: Pick<CanvasFilterInput, 'sex' | 'living'>,
): FilterState {
  const sexAll = filters.sex.length === 0;
  const livingAll = filters.living.length === 0;
  return {
    sex: {
      M: sexAll || filters.sex.includes('M'),
      F: sexAll || filters.sex.includes('F'),
      U: sexAll || filters.sex.includes('U'),
    },
    living: {
      living: livingAll || filters.living.includes('living'),
      deceased: livingAll || filters.living.includes('deceased'),
      unknown: livingAll || filters.living.includes('unknown'),
    },
  };
}

/** Extract a 4-digit year from a (possibly fuzzy) date string, or null if no
 *  year can be parsed. Used by the canvas year-range predicates so undated
 *  nodes pass any range filter (rather than being punished for missing data). */
function parseYear(date: string | null | undefined): number | null {
  if (!date) return null;
  const m = date.match(/(\d{4})/);
  return m ? Number.parseInt(m[1], 10) : null;
}

function lower(s: string | null | undefined): string {
  return (s ?? '').toLowerCase();
}

/** True when the node passes every active dimension. Empty / default values
 *  on a dimension cause that dimension to short-circuit to true. */
export function matchesCanvasFilters(
  data: PersonNodeData,
  filters: CanvasFilterInput,
  proposedPersonIds?: Set<string>,
): boolean {
  // sex: empty array OR all 3 selected means pass.
  if (filters.sex.length > 0 && filters.sex.length < 3) {
    if (!filters.sex.includes(data.sex as 'M' | 'F' | 'U')) return false;
  }
  // living: empty OR all 3 selected means pass.
  if (filters.living.length > 0 && filters.living.length < 3) {
    if (!filters.living.includes(livingStatus(data))) return false;
  }
  // validation: empty OR both selected means pass.
  if (filters.validation.length === 1) {
    if (data.validation !== filters.validation[0]) return false;
  }
  // born range — undated nodes pass.
  if (filters.bornFrom !== null || filters.bornTo !== null) {
    const y = parseYear(data.birthDate);
    if (y !== null) {
      if (filters.bornFrom !== null && y < filters.bornFrom) return false;
      if (filters.bornTo !== null && y > filters.bornTo) return false;
    }
  }
  // died range — undated nodes pass.
  if (filters.diedFrom !== null || filters.diedTo !== null) {
    const y = parseYear(data.deathDate);
    if (y !== null) {
      if (filters.diedFrom !== null && y < filters.diedFrom) return false;
      if (filters.diedTo !== null && y > filters.diedTo) return false;
    }
  }
  // place — canvas matches against `birthPlace` only regardless of placeScope
  // (no per-event place data on canvas nodes; the panel surfaces a hint).
  if (filters.place.trim() !== '') {
    const needle = lower(filters.place.trim());
    if (!lower(data.birthPlace).includes(needle)) return false;
  }
  // citations: bucket against sourcesCount.
  if (filters.citations !== 'any') {
    const c = data.sourcesCount ?? 0;
    if (filters.citations === 'none' && c !== 0) return false;
    if (filters.citations === 'gte1' && c < 1) return false;
    if (filters.citations === 'gte3' && c < 3) return false;
  }
  // hasProposals: silent no-op if the canvas didn't pass a proposed-id set
  // (e.g. proposedRelationships not threaded through). When the set IS
  // provided, only members pass.
  if (filters.hasProposals && proposedPersonIds) {
    if (!proposedPersonIds.has(data.id as string)) return false;
  }
  // completeness threshold.
  if (filters.complGte !== null) {
    const c = data.completeness ?? 0;
    if (c < filters.complGte) return false;
  }
  // q: free-text substring match against givenName + surname.
  if (filters.q.trim() !== '') {
    const needle = lower(filters.q.trim());
    const hay = `${lower(data.givenName)} ${lower(data.surname)}`;
    if (!hay.includes(needle)) return false;
  }
  return true;
}

/** Decorate every non-draft person node with `dimmed = !matches(filters)`.
 *  Passes drafts through untouched. Pure: returns a new node array with
 *  fresh data objects. */
export function applyFilters(
  nodes: Node[],
  filters: CanvasFilterInput,
  proposedPersonIds?: Set<string>,
): Node[] {
  return nodes.map((node) => {
    if (node.type === 'draftPerson') return node;
    const data = node.data as PersonNodeData;
    const dimmed = !matchesCanvasFilters(data, filters, proposedPersonIds);
    return { ...node, data: { ...data, dimmed } };
  });
}

export function applyEdgeFilters(edges: Edge[], nodes: Node[]): Edge[] {
  const dimmedIds = new Set(nodes.filter((n) => (n.data as PersonNodeData)?.dimmed).map((n) => n.id));
  return edges.map((edge) => ({
    ...edge,
    style: {
      ...edge.style,
      opacity: dimmedIds.has(edge.source) || dimmedIds.has(edge.target) ? 0.3 : 1,
    },
  }));
}

export { NODE_WIDTH, NODE_HEIGHT, COMPACT_NODE_WIDTH, COMPACT_NODE_HEIGHT };

/** Card size and the smallest gap between two cards in a row (a couple's),
 *  for placing people without overlapping anyone. */
export function cardSpacing(style: NodeStyle): { width: number; height: number; gap: number } {
  return style === 'compact'
    ? { width: COMPACT_NODE_WIDTH, height: COMPACT_NODE_HEIGHT, gap: COMPACT_PARTNER_GAP }
    : { width: NODE_WIDTH, height: NODE_HEIGHT, gap: PARTNER_GAP };
}

/** Side of a person card's connection handle (`!h-2 !w-2` in person-node). */
const HANDLE_SIZE = 8;

function personHandles(width: number, height: number): NonNullable<Node['handles']> {
  const half = HANDLE_SIZE / 2;
  const box = { width: HANDLE_SIZE, height: HANDLE_SIZE };
  return [
    { id: null, type: 'target', position: Position.Top, x: width / 2 - half, y: -half, ...box },
    { id: null, type: 'source', position: Position.Bottom, x: width / 2 - half, y: height - half, ...box },
    { id: 'right', type: 'source', position: Position.Right, x: width - half, y: height / 2 - half, ...box },
    { id: 'left', type: 'target', position: Position.Left, x: -half, y: height / 2 - half, ...box },
  ];
}

function geometry(width: number, height: number) {
  return {
    initialWidth: width,
    initialHeight: height,
    measured: { width, height },
    handles: personHandles(width, height),
  } satisfies Pick<Node, 'initialWidth' | 'initialHeight' | 'measured' | 'handles'>;
}

const PERSON_GEOMETRY: Record<NodeStyle, ReturnType<typeof geometry>> = {
  wide: geometry(NODE_WIDTH, NODE_HEIGHT),
  compact: geometry(COMPACT_NODE_WIDTH, COMPACT_NODE_HEIGHT),
};

/**
 * Size and handle positions of a person card, declared up front. Without
 * them React Flow mounts every node once to measure it, even with
 * `onlyRenderVisibleElements`, so a 2,000-person tree rendered 2,000 cards
 * before culling to the dozen on screen. `measured` is included because
 * React Flow only treats a node as ready (and only runs fitView) once it
 * has a measured size, and off-screen nodes are never measured. The numbers
 * match person-node's fixed card sizes (`h-[70px] w-[240px]`,
 * `h-[64px] w-[120px]`); nodes that do render are still measured by React
 * Flow.
 */
export function personNodeGeometry(style: NodeStyle) {
  return PERSON_GEOMETRY[style];
}

/** Spacing the group frames use for a card style, matching the layout's gaps. */
export function groupFrameOptions(style: NodeStyle) {
  const compact = style === 'compact';
  const nodesep = compact ? COMPACT_NODESEP : NODESEP;
  const height = compact ? COMPACT_NODE_HEIGHT : NODE_HEIGHT;
  const ranksep = compact ? COMPACT_RANKSEP : RANKSEP;
  return {
    padding: compact ? 12 : 16,
    // Siblings sit nodesep apart and cousins' families 2 × nodesep: one frame covers both.
    nodeGap: nodesep * 2,
    rowStep: height + ranksep,
    insetStep: 6,
  };
}
