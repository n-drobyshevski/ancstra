import { memo } from 'react';
import { BaseEdge, getSmoothStepPath, getStraightPath, type Edge, type EdgeProps } from '@xyflow/react';
import type { EdgeStyle } from '@/lib/tree/view-prefs-storage';
import { UNKNOWN_PARENTS_GAP } from './tree-utils';

type SiblingEdgeType = Edge<{ familyId: string; pathStyle?: EdgeStyle }, 'sibling'>;

/** One sibling's part of the bar below the "parents unknown" marker. Every part
 *  turns at the same height, so together they read as one bar even when the
 *  siblings are not on one row. */
function SiblingEdgeComponent({ id, sourceX, sourceY, targetX, targetY, data }: EdgeProps<SiblingEdgeType>) {
  const ends = { sourceX, sourceY, targetX, targetY };
  const [path] = data?.pathStyle === 'straight'
    ? getStraightPath(ends)
    : getSmoothStepPath({
        ...ends,
        centerY: sourceY + UNKNOWN_PARENTS_GAP / 2,
        // The default offset (20) is longer than half the gap and would make the
        // line overshoot the bar.
        offset: 0,
        borderRadius: data?.pathStyle === 'stepped' ? 0 : 8,
      });
  return <BaseEdge id={id} path={path} style={{ stroke: 'var(--color-muted-foreground)', strokeWidth: 2 }} />;
}

export const SiblingEdge = memo(SiblingEdgeComponent);
