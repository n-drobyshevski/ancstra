import dagre from '@dagrejs/dagre';

export const NODE_WIDTH = 184;
export const NODE_HEIGHT = 64;

export interface GraphLink {
  id: string;
  from: string;
  to: string;
  relation: 'parent_child' | 'spouse' | 'partner' | 'sibling';
}

export type Side = 'top' | 'bottom' | 'left' | 'right';

const GAP = 48;

/**
 * Top-left corner of every factsheet: parents above children, couples and
 * siblings level. Factsheets without links stand in rows below, so they do not
 * stretch the drawing until nothing in it can be read.
 */
export function layoutGraph(ids: string[], links: GraphLink[]): Map<string, { x: number; y: number }> {
  const linked = new Set(links.flatMap((l) => [l.from, l.to]));
  const at = layoutLinked(ids.filter((id) => linked.has(id)), links);
  const right = Math.max(0, ...[...at.values()].map((p) => p.x + NODE_WIDTH));
  const below = at.size > 0 ? Math.max(...[...at.values()].map((p) => p.y)) + NODE_HEIGHT + 2 * GAP : 0;
  const columns = Math.max(3, Math.floor((right + GAP) / (NODE_WIDTH + GAP)));
  ids.filter((id) => !linked.has(id)).forEach((id, i) => {
    at.set(id, { x: (i % columns) * (NODE_WIDTH + GAP), y: below + Math.floor(i / columns) * (NODE_HEIGHT + GAP / 2) });
  });
  return at;
}

function layoutLinked(ids: string[], links: GraphLink[]): Map<string, { x: number; y: number }> {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: 'TB', ranksep: 72, nodesep: GAP });
  for (const id of ids) g.setNode(id, { width: NODE_WIDTH, height: NODE_HEIGHT });

  const parentLinks = links.filter((l) => l.relation === 'parent_child');
  const hasParents = new Set(parentLinks.map((l) => l.to));
  const hasChildren = new Set(parentLinks.map((l) => l.from));
  for (const l of parentLinks) g.setEdge(l.from, l.to);
  // Only parent links set the height of a card. Someone known only as a spouse
  // or a sibling borrows the other one's parents and children to stand level.
  for (const { from, to, relation } of links) {
    if (relation === 'parent_child') continue;
    for (const [known, other] of [[from, to], [to, from]] as const) {
      for (const p of parentLinks) {
        if (p.to === known && p.from !== other && !hasParents.has(other)) g.setEdge(p.from, other);
        if (relation !== 'sibling' && p.from === known && p.to !== other && !hasChildren.has(other)) g.setEdge(other, p.to);
      }
    }
  }
  dagre.layout(g);
  return new Map(ids.map((id) => {
    const { x, y } = g.node(id);
    return [id, { x: x - NODE_WIDTH / 2, y: y - NODE_HEIGHT / 2 }];
  }));
}

/** Sides of the two cards a line joins, so it never crosses the cards themselves. */
export function sidesFor(a: { x: number; y: number }, b: { x: number; y: number }): [Side, Side] {
  if (Math.abs(a.y - b.y) >= NODE_HEIGHT) return a.y < b.y ? ['bottom', 'top'] : ['top', 'bottom'];
  return a.x < b.x ? ['right', 'left'] : ['left', 'right'];
}
