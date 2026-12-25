import { memo } from 'react';
import { type Edge, type EdgeProps, getStraightPath, BaseEdge } from '@xyflow/react';
import type { EdgeStyle } from '@/lib/tree/view-prefs-storage';

type PartnerEdgeType = Edge<{
  familyId: string;
  pending?: boolean;
  /** Height at which the line passes the cards in its way. */
  detourY?: number;
  pathStyle?: EdgeStyle;
}, 'partner'>;

/** Distance from a card to the turn of a detour. */
const DETOUR_STUB = 16;

/** Path through right-angled `points` with rounded corners. */
function orthogonalPath(points: [number, number][], radius: number): string {
  return points.map(([x, y], i) => {
    const prev = points[i - 1];
    const next = points[i + 1];
    if (!prev) return `M${x} ${y}`;
    if (!next) return `L${x} ${y}`;
    const toward = ([px, py]: [number, number]) => {
      const length = Math.hypot(px - x, py - y) || 1;
      const r = Math.min(radius, length / 2);
      return `${x + ((px - x) / length) * r} ${y + ((py - y) / length) * r}`;
    };
    return `L${toward(prev)}Q${x} ${y} ${toward(next)}`;
  }).join('');
}

/** Spouses: a double line, the usual sign for a marriage in family trees. It
 *  cannot be mistaken for the single lines between parents and children. */
function PartnerEdgeComponent({
  id, sourceX, sourceY, targetX, targetY, data,
}: EdgeProps<PartnerEdgeType>) {
  const y = data?.detourY;
  const path = y === undefined
    ? getStraightPath({ sourceX, sourceY, targetX, targetY })[0]
    : orthogonalPath([
        [sourceX, sourceY],
        [sourceX + DETOUR_STUB, sourceY],
        [sourceX + DETOUR_STUB, y],
        [targetX - DETOUR_STUB, y],
        [targetX - DETOUR_STUB, targetY],
        [targetX, targetY],
      ], data?.pathStyle === 'stepped' ? 0 : 8);

  if (data?.pending) {
    return <BaseEdge id={id} path={path} style={{ stroke: 'var(--color-muted-foreground)', strokeWidth: 2, strokeDasharray: '6,4', animation: 'edge-dash-flow 0.5s linear infinite' }} />;
  }
  return (
    <>
      <BaseEdge id={id} path={path} style={{ stroke: 'var(--color-muted-foreground)', strokeWidth: 6 }} />
      <path d={path} fill="none" pointerEvents="none" style={{ stroke: 'var(--color-background)', strokeWidth: 2.5 }} />
    </>
  );
}

export const PartnerEdge = memo(PartnerEdgeComponent);
