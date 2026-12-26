/**
 * Changes to a saved layout that name people instead of pixels: arrange the
 * whole tree, put cards in an order, move a branch, colour cards. Pure; the
 * connector's layout tool saves the result (lib/tree/save-layout-edits.ts).
 */
import type { Node } from '@xyflow/react';
import type { TreeData } from '@ancstra/shared';
import type { TreeGroupColor } from '@ancstra/db/vocab';
import {
  applyDagreLayout,
  cardSpacing,
  treeDataToFlow,
  type CardColors,
  type LayoutDataV2,
  type NodeStyle,
} from '@/components/tree/tree-utils';
import { bendIntoFan } from './fan-layout';
import { withSavedPositions } from './place-new-nodes';
import { computeAncestors, computeDescendants } from './topology';
import type { LayoutMerge } from './merge-layout';
import type { Point } from './tween-positions';

export type Relatives = 'descendants' | 'ancestors';

export interface CardSelection {
  personIds: string[];
  /** Also everyone below or above these people. */
  include?: Relatives;
}

export interface ArrangementEdits {
  /** Auto layout: the family rows, or the same rows bent into a fan. Runs first. */
  arrange?: 'rows' | 'fan';
  /** Each entry: these cards, with whoever comes along, left to right in this order. */
  order?: CardSelection[];
  /** `to` is where the first person's card goes; the others keep their distance to it. */
  move?: (CardSelection & ({ to: Point } | { by: Point }))[];
  colour?: (CardSelection & { colour: TreeGroupColor | null })[];
}

/** Something about the request that the caller has to fix. */
export class ArrangementError extends Error {}

/** Where every card is, including people the saved layout doesn't know yet. */
export interface Arrangement {
  positions: Map<string, Point>;
  fan: LayoutDataV2['fan'] | null;
  nodeStyle: NodeStyle;
  colors: CardColors;
}

/** Lays a tree out by the auto layout rules, once per card size. */
export function makeAutoLayout(data: TreeData, opts: { genealogicalOrdering: boolean }) {
  const { nodes, edges } = treeDataToFlow(data, opts);
  const done = new Map<NodeStyle, Node[]>();
  return {
    edges,
    laidOut(style: NodeStyle): Node[] {
      const laid = done.get(style) ?? applyDagreLayout(nodes, edges, undefined, style, opts);
      done.set(style, laid);
      return laid;
    },
  };
}
export type AutoLayout = ReturnType<typeof makeAutoLayout>;

const positionsOf = (nodes: Node[]) => new Map(nodes.map((n) => [n.id, { x: n.position.x, y: n.position.y }]));

/** The arrangement as the canvas shows it. */
export function readArrangement(auto: AutoLayout, saved: LayoutDataV2): Arrangement {
  const nodeStyle = saved.nodeStyle ?? 'wide';
  return {
    positions: positionsOf(withSavedPositions(auto.laidOut(nodeStyle), saved.positions, auto.edges, cardSpacing(nodeStyle))),
    fan: saved.fan ?? null,
    nodeStyle,
    colors: saved.colors ?? {},
  };
}

function partnersIn(data: TreeData): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const { partner1Id: a, partner2Id: b } of data.families) {
    if (!a || !b) continue;
    out.set(a, [...(out.get(a) ?? []), b]);
    out.set(b, [...(out.get(b) ?? []), a]);
  }
  return out;
}

function relativesOf(id: string, include: Relatives | undefined, data: TreeData): string[] {
  if (!include) return [];
  return [...(include === 'ancestors' ? computeAncestors(id, data) : computeDescendants(id, data))];
}

/** Pairs of cards on top of each other, at least one of them in `moved`. */
export function overlaps(positions: ReadonlyMap<string, Point>, moved: ReadonlySet<string>, style: NodeStyle): [string, string][] {
  const { width, height } = cardSpacing(style);
  const cards = [...positions].sort(([, a], [, b]) => a.y - b.y);
  const out: [string, string][] = [];
  for (let i = 0; i < cards.length; i += 1) {
    const [id, at] = cards[i];
    for (let k = i + 1; k < cards.length && cards[k][1].y - at.y < height; k += 1) {
      const [other, there] = cards[k];
      if (Math.abs(there.x - at.x) < width && (moved.has(id) || moved.has(other))) out.push([id, other]);
    }
  }
  return out;
}

export interface EditedArrangement {
  /** What to save: only what the edits changed. */
  change: LayoutMerge;
  after: Arrangement;
  moved: Set<string>;
  coloured: Set<string>;
}

/** Applies the edits in a fixed order: arrange, order, move, colour. */
export function editArrangement(data: TreeData, auto: AutoLayout, before: Arrangement, edits: ArrangementEdits): EditedArrangement {
  const known = new Set(data.persons.map((p) => p.id));
  const named = [...(edits.order ?? []), ...(edits.move ?? []), ...(edits.colour ?? [])].flatMap((s) => s.personIds);
  const unknown = [...new Set(named.filter((id) => !known.has(id)))];
  if (unknown.length > 0) throw new ArrangementError(`Not in the tree: ${unknown.slice(0, 10).join(', ')}${unknown.length > 10 ? ', …' : ''}.`);

  const card = cardSpacing(before.nodeStyle);
  let positions = new Map(before.positions);
  let fan = before.fan;
  if (edits.arrange) {
    const rows = auto.laidOut(before.nodeStyle);
    const bent = edits.arrange === 'fan' ? bendIntoFan(rows, card) : null;
    positions = positionsOf(bent?.nodes ?? rows);
    fan = bent?.hub ?? null;
  }

  // Couples stay together: whoever moves with a branch brings their partners.
  const partners = partnersIn(data);
  const branch = (id: string, include: Relatives | undefined): Set<string> => {
    const blood = [id, ...relativesOf(id, include, data)];
    return new Set(include ? blood.flatMap((p) => [p, ...(partners.get(p) ?? [])]) : blood);
  };
  const shift = (ids: Iterable<string>, dx: number, dy: number) => {
    for (const id of ids) {
      const at = positions.get(id);
      if (at) positions.set(id, { x: at.x + dx, y: at.y + dy });
    }
  };

  for (const { personIds, include } of edits.order ?? []) {
    if (fan) throw new ArrangementError('This layout is a fan, where cards have no left-to-right order. Use move, or arrange it as rows first.');
    const listed = new Set(personIds);
    if (listed.size < 2 || listed.size !== personIds.length) throw new ArrangementError('An order needs at least two different people.');
    const taken = new Set(personIds);
    const blocks = personIds.map((id) => {
      const whole = [...branch(id, include)];
      const inside = whole.find((m) => m !== id && listed.has(m));
      if (inside) throw new ArrangementError(`${inside} belongs to the branch of ${id}, so the two cannot be put side by side with include. Name people from separate branches, or leave include out.`);
      const members = [id, ...whole.filter((m) => !taken.has(m) && positions.has(m))];
      for (const m of members) taken.add(m);
      const xs = members.map((m) => positions.get(m)!.x);
      return { members, left: Math.min(...xs), right: Math.max(...xs) + card.width };
    });
    // The gaps stay where they are and the cards change places between them.
    const now = [...blocks].sort((a, b) => a.left - b.left);
    const gaps = now.slice(1).map((b, i) => Math.max(card.gap, b.left - now[i].right));
    let x = now[0].left;
    blocks.forEach((b, i) => {
      shift(b.members, x - b.left, 0);
      x += b.right - b.left + (gaps[i] ?? 0);
    });
  }

  for (const m of edits.move ?? []) {
    const members = new Set(m.personIds.flatMap((id) => [...branch(id, m.include)]));
    const anchor = positions.get(m.personIds[0])!;
    const by = 'to' in m ? { x: m.to.x - anchor.x, y: m.to.y - anchor.y } : m.by;
    shift(members, by.x, by.y);
  }

  const colors = { ...before.colors };
  const recoloured: Record<string, TreeGroupColor | null> = {};
  for (const { personIds, include, colour } of edits.colour ?? []) {
    for (const id of personIds.flatMap((p) => [p, ...relativesOf(p, include, data)])) {
      if (colour) colors[id] = colour;
      else delete colors[id];
      recoloured[id] = colour;
    }
  }
  for (const [id, colour] of Object.entries(recoloured)) if ((before.colors[id] ?? null) === colour) delete recoloured[id];

  const moved = new Set([...positions].filter(([id, at]) => {
    const was = before.positions.get(id);
    return !was || was.x !== at.x || was.y !== at.y;
  }).map(([id]) => id));
  // Auto layout settles everyone, also those who happen to stay put.
  const placed = edits.arrange ? [...positions] : [...positions].filter(([id]) => moved.has(id));
  return {
    change: {
      ...(placed.length > 0 ? { positions: Object.fromEntries(placed) } : {}),
      ...(edits.arrange ? { fan } : {}),
      ...(Object.keys(recoloured).length > 0 ? { colors: recoloured } : {}),
    },
    after: { positions, fan, nodeStyle: before.nodeStyle, colors },
    moved,
    coloured: new Set(Object.keys(recoloured)),
  };
}

/** The people a selection names, for reading. Unknown ids are left out. */
export function selectedPeople(data: TreeData, { personIds, include }: CardSelection): Set<string> {
  const known = new Set(data.persons.map((p) => p.id));
  return new Set(personIds.filter((id) => known.has(id)).flatMap((id) => [id, ...relativesOf(id, include, data)]));
}
