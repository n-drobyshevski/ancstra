import type { Node } from '@xyflow/react';
import type { TreeData } from '@ancstra/shared';
import { applyDagreLayout, treeDataToFlow } from '@/components/tree/tree-utils';

/**
 * Positions for the phone canvas, computed on the server.
 *
 * Phones always draw compact cards with genealogical ordering, so one layout
 * fits every phone. Laying out a few thousand people still costs a slow phone
 * a few hundred milliseconds of main-thread time; the server does it once per
 * tree version and the phone only applies the numbers.
 *
 * `xs`/`ys` follow the node order of `treeDataToFlow(treeData)`, which is
 * deterministic for a given `TreeData`. `fingerprint` names the exact tree the
 * positions were computed from; the page drops the layout when it doesn't match
 * the tree it renders.
 */
export interface PhoneTreeLayout {
  fingerprint: string;
  xs: number[];
  ys: number[];
}

/** Below this many people the phone lays the tree out in well under 100 ms,
 *  so a server round of layout isn't worth its payload. */
export const PHONE_LAYOUT_MIN_PERSONS = 200;

const round1 = (n: number) => Math.round(n * 10) / 10;

export function computePhoneTreeLayout(
  data: TreeData,
  fingerprint: string,
): PhoneTreeLayout {
  const { nodes, edges } = treeDataToFlow(data, { genealogicalOrdering: true });
  const laid = applyDagreLayout(nodes, edges, undefined, 'compact', {
    genealogicalOrdering: true,
  });
  return {
    fingerprint,
    xs: laid.map((n) => round1(n.position.x)),
    ys: laid.map((n) => round1(n.position.y)),
  };
}

/**
 * Apply a server layout to the canvas's raw nodes. Returns null when the
 * layout doesn't line up with the nodes, so the caller falls back to running
 * the layout itself.
 */
export function applyPhoneTreeLayout(
  rawNodes: Node[],
  layout: PhoneTreeLayout,
): Node[] | null {
  if (layout.xs.length !== rawNodes.length || layout.ys.length !== rawNodes.length) {
    return null;
  }
  return rawNodes.map((n, i) => ({
    ...n,
    position: { x: layout.xs[i], y: layout.ys[i] },
  }));
}
