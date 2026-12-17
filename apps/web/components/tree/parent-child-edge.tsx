import { memo } from 'react';
import {
  type Edge,
  type EdgeProps,
  getSmoothStepPath,
  getStraightPath,
  BaseEdge,
  useInternalNode,
} from '@xyflow/react';
import type { EdgeStyle } from '@/lib/tree/view-prefs-storage';

type ParentChildEdgeType = Edge<{
  validationStatus: string;
  familyId: string;
  /** Other partner of a two-parent family. When both parents sit side by
   *  side, the line drops from the middle of their partner line. */
  coParentId?: string;
  pending?: boolean;
  pathStyle?: EdgeStyle;
}, 'parentChild'>;

const statusStyles = {
  confirmed: { strokeDasharray: 'none' },
  proposed: { strokeDasharray: '5,5' },
  disputed: { strokeDasharray: '2,4' },
} as const;

const STROKE = 'var(--tree-edge, var(--color-muted-foreground))';

interface PathArgs {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
}

// Switch React Flow path algorithm by user pref. Default ('curved') preserves
// today's look (smoothstep with borderRadius 8) so first paint is unchanged
// for users who haven't touched the menu.
export function getParentChildEdgePath(style: EdgeStyle | undefined, args: PathArgs): string {
  switch (style) {
    case 'straight':
      return getStraightPath(args)[0];
    case 'stepped':
      return getSmoothStepPath({ ...args, borderRadius: 0 })[0];
    case 'curved':
    default:
      return getSmoothStepPath({ ...args, borderRadius: 8 })[0];
  }
}

export interface FamilyPathArgs {
  /** Junction: midpoint of the partner line between the two parents. */
  junctionX: number;
  junctionY: number;
  /** Bottom edge of the parent row (the primary parent's bottom handle). */
  parentBottomY: number;
  targetX: number;
  targetY: number;
}

const r = (n: number) => Math.round(n * 100) / 100;

/**
 * Path from a couple's junction down to one child. Siblings share the
 * trunk and the horizontal bus (both depend only on the parents and the
 * row spacing), so a family reads as one bracket rather than one line per
 * child from a single parent.
 */
export function getFamilyEdgePath(style: EdgeStyle | undefined, a: FamilyPathArgs): string {
  const { junctionX: jx, junctionY: jy, parentBottomY, targetX: tx, targetY: ty } = a;
  const busY = parentBottomY + (ty - parentBottomY) / 2;

  if (style === 'straight') {
    return `M ${r(jx)},${r(jy)} L ${r(jx)},${r(parentBottomY)} L ${r(tx)},${r(ty)}`;
  }

  const dx = tx - jx;
  // Child directly under the junction: one vertical line.
  if (Math.abs(dx) < 1) {
    return `M ${r(jx)},${r(jy)} L ${r(tx)},${r(ty)}`;
  }

  const radius = style === 'stepped' ? 0 : Math.min(8, Math.abs(dx) / 2, (ty - busY) / 2);
  const dir = Math.sign(dx);
  return [
    `M ${r(jx)},${r(jy)}`,
    `L ${r(jx)},${r(busY - radius)}`,
    `Q ${r(jx)},${r(busY)} ${r(jx + dir * radius)},${r(busY)}`,
    `L ${r(tx - dir * radius)},${r(busY)}`,
    `Q ${r(tx)},${r(busY)} ${r(tx)},${r(busY + radius)}`,
    `L ${r(tx)},${r(ty)}`,
  ].join(' ');
}

function nodeBox(n: ReturnType<typeof useInternalNode>) {
  if (!n) return null;
  const w = n.measured?.width ?? n.width;
  const h = n.measured?.height ?? n.height;
  if (!w || !h) return null;
  const { x, y } = n.internals.positionAbsolute;
  return { cx: x + w / 2, cy: y + h / 2, w, h };
}

function ParentChildEdgeComponent({
  id, source, sourceX, sourceY, targetX, targetY, data,
}: EdgeProps<ParentChildEdgeType>) {
  const primary = useInternalNode(source);
  const coParent = useInternalNode(data?.coParentId ?? '');

  let edgePath: string | null = null;
  const a = nodeBox(primary);
  const b = nodeBox(coParent);
  if (a && b) {
    // Only use the junction when the two parents are actually neighbours on
    // the same row. After free dragging (or with a spouse in between) the
    // midpoint could land on another card, so fall back to the plain edge.
    const sameRow = Math.abs(a.cy - b.cy) < a.h / 2;
    const adjacent = Math.abs(a.cx - b.cx) <= (a.w + b.w) / 2 + 120;
    if (sameRow && adjacent) {
      edgePath = getFamilyEdgePath(data?.pathStyle, {
        junctionX: (a.cx + b.cx) / 2,
        junctionY: (a.cy + b.cy) / 2,
        parentBottomY: sourceY,
        targetX,
        targetY,
      });
    }
  }
  if (!edgePath) {
    edgePath = getParentChildEdgePath(data?.pathStyle, { sourceX, sourceY, targetX, targetY });
  }

  if (data?.pending) {
    return (
      <BaseEdge id={id} path={edgePath} style={{ stroke: STROKE, strokeWidth: 1.5, strokeDasharray: '6,4', animation: 'edge-dash-flow 0.5s linear infinite' }} />
    );
  }
  const status = data?.validationStatus ?? 'confirmed';
  const s = statusStyles[status as keyof typeof statusStyles] ?? statusStyles.confirmed;
  return (
    <BaseEdge id={id} path={edgePath} style={{ stroke: STROKE, strokeWidth: 1.5, strokeDasharray: s.strokeDasharray }} />
  );
}

export const ParentChildEdge = memo(ParentChildEdgeComponent);
