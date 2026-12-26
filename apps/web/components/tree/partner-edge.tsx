import { memo } from 'react';
import { type Edge, type EdgeProps, getStraightPath, BaseEdge, useInternalNode } from '@xyflow/react';
import { useFanHub } from '@/lib/tree/fan-context';

type RelationshipType = 'married' | 'civil_union' | 'domestic_partner' | 'unmarried' | 'unknown';

type PartnerEdgeType = Edge<{
  familyId: string;
  relationshipType?: RelationshipType;
  validationStatus?: 'confirmed' | 'proposed' | 'disputed';
  pending?: boolean;
  /** See `useFanHub`. */
  flat?: boolean;
}, 'partner'>;

const STROKE = 'var(--tree-edge, var(--color-muted-foreground))';

/** Formal unions get the conventional double line; other partnerships a single one. */
export function isFormalUnion(t: RelationshipType | undefined): boolean {
  return t === 'married' || t === 'civil_union';
}

/** Two parallel lines `gap` px apart, offset perpendicular to the segment. */
export function getDoubleLinePath(
  sx: number, sy: number, tx: number, ty: number, gap = 3,
): string {
  const len = Math.hypot(tx - sx, ty - sy) || 1;
  const ox = (-(ty - sy) / len) * (gap / 2);
  const oy = ((tx - sx) / len) * (gap / 2);
  const f = (n: number) => Math.round(n * 100) / 100;
  return (
    `M ${f(sx + ox)},${f(sy + oy)} L ${f(tx + ox)},${f(ty + oy)} ` +
    `M ${f(sx - ox)},${f(sy - oy)} L ${f(tx - ox)},${f(ty - oy)}`
  );
}

function centre(n: ReturnType<typeof useInternalNode>) {
  const w = n?.measured?.width ?? n?.width;
  const h = n?.measured?.height ?? n?.height;
  if (!n || !w || !h) return null;
  const { x, y } = n.internals.positionAbsolute;
  return { x: x + w / 2, y: y + h / 2 };
}

function PartnerEdgeComponent({
  id, source, target, data, ...props
}: EdgeProps<PartnerEdgeType>) {
  let { sourceX, sourceY, targetX, targetY } = props;
  // In the fan, partners side by side on a ring are not level, so the line
  // joins the two cards' centres; the cards cover all but the gap.
  const fan = useFanHub(data?.flat);
  const a = centre(useInternalNode(source));
  const b = centre(useInternalNode(target));
  if (fan && a && b) {
    [sourceX, sourceY, targetX, targetY] = [a.x, a.y, b.x, b.y];
  }
  if (data?.pending) {
    const [edgePath] = getStraightPath({ sourceX, sourceY, targetX, targetY });
    return (
      <BaseEdge
        id={id}
        path={edgePath}
        style={{ stroke: STROKE, strokeWidth: 1.5, strokeDasharray: '6,4', animation: 'edge-dash-flow 0.5s linear infinite' }}
      />
    );
  }

  const dashed = data?.validationStatus === 'proposed' || data?.validationStatus === 'disputed';
  const strokeDasharray = dashed ? '5,4' : undefined;

  if (isFormalUnion(data?.relationshipType)) {
    return (
      <BaseEdge
        id={id}
        path={getDoubleLinePath(sourceX, sourceY, targetX, targetY)}
        style={{ stroke: STROKE, strokeWidth: 1.25, strokeDasharray }}
      />
    );
  }

  const [edgePath] = getStraightPath({ sourceX, sourceY, targetX, targetY });
  return <BaseEdge id={id} path={edgePath} style={{ stroke: STROKE, strokeWidth: 1.5, strokeDasharray }} />;
}

export const PartnerEdge = memo(PartnerEdgeComponent);
