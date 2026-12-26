import { memo } from 'react';
import { BaseEdge, getSmoothStepPath, getStraightPath, useInternalNode, type Edge, type EdgeProps, type InternalNode } from '@xyflow/react';
import type { EdgeStyle } from '@/lib/tree/view-prefs-storage';
import { useFanHub } from '@/lib/tree/fan-context';
import { fanPolar, getFanEdgePath } from '@/lib/tree/fan-layout';
import { UNKNOWN_PARENTS_GAP } from './tree-utils';

type SiblingEdgeType = Edge<{ familyId: string; pathStyle?: EdgeStyle; flat?: boolean }, 'sibling'>;

const middleOf = ({ internals, measured }: InternalNode) => ({
  x: internals.positionAbsolute.x + (measured.width ?? 0) / 2,
  y: internals.positionAbsolute.y + (measured.height ?? 0) / 2,
});

/** One sibling's part of the bar below the "parents unknown" marker. Every part
 *  turns at the same height, so together they read as one bar even when the
 *  siblings are not on one row. */
function SiblingEdgeComponent({ id, source, target, sourceX, sourceY, targetX, targetY, data }: EdgeProps<SiblingEdgeType>) {
  const hub = useFanHub(data?.flat);
  const marker = useInternalNode(source);
  const card = useInternalNode(target);
  const ends = { sourceX, sourceY, targetX, targetY };
  let path: string;
  if (hub && marker && card) {
    // The marker sits on the arc, and cards can lie on any side of it. Lines
    // run between middles; the marker and the cards cover the ends.
    const from = middleOf(marker);
    path = getFanEdgePath(hub, from, middleOf(card), data?.pathStyle === 'straight', fanPolar(hub, from).r);
  } else if (data?.pathStyle === 'straight') {
    [path] = getStraightPath(ends);
  } else {
    [path] = getSmoothStepPath({
      ...ends,
      centerY: sourceY + UNKNOWN_PARENTS_GAP / 2,
      // The default offset (20) is longer than half the gap and would make the
      // line overshoot the bar.
      offset: 0,
      borderRadius: data?.pathStyle === 'stepped' ? 0 : 8,
    });
  }
  return <BaseEdge id={id} path={path} style={{ stroke: 'var(--tree-edge, var(--color-muted-foreground))', strokeWidth: 1.5 }} />;
}

export const SiblingEdge = memo(SiblingEdgeComponent);
