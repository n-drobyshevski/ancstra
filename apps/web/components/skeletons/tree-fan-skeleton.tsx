import { Skeleton } from '@/components/ui/skeleton';
import { slotAngles } from '@/lib/tree/fan';
import { cn } from '@/lib/utils';
import { TreeToolbarSkeleton } from './tree-canvas-skeleton';

/**
 * Loading state for the ancestor fan (?chart=fan). Same geometry as
 * tree-fan-chart: a centre disc and rings split 2 / 4 / 8 ways, father's
 * side left, mother's right, so the first paint already reads as "a fan is
 * loading" and nothing jumps when the real chart measures and draws.
 */

const RINGS = 3;
const R = 100;
const R0 = R * 0.24;
const RING = (R - R0) / RINGS;

const rad = (deg: number) => (deg * Math.PI) / 180;
const pt = (r: number, deg: number) => [r * Math.sin(rad(deg)), -r * Math.cos(rad(deg))] as const;

function wedgePath(r1: number, r2: number, a1: number, a2: number): string {
  const large = a2 - a1 > 180 ? 1 : 0;
  const [x1, y1] = pt(r2, a1);
  const [x2, y2] = pt(r2, a2);
  const [x3, y3] = pt(r1, a2);
  const [x4, y4] = pt(r1, a1);
  const f = (n: number) => n.toFixed(2);
  return `M${f(x1)} ${f(y1)} A${r2} ${r2} 0 ${large} 1 ${f(x2)} ${f(y2)} L${f(x3)} ${f(y3)} A${r1} ${r1} 0 ${large} 0 ${f(x4)} ${f(y4)} Z`;
}

/** Just the rings, filling (and centred in) their container. */
export function FanRingsSkeleton({ className }: { className?: string }) {
  const wedges: string[] = [];
  for (let g = 1; g <= RINGS; g++) {
    const r1 = R0 + (g - 1) * RING;
    for (let i = 0; i < 2 ** g; i++) {
      const { start, end } = slotAngles(g, i);
      wedges.push(wedgePath(r1 + 0.6, r1 + RING - 0.6, start + 0.5, end - 0.5));
    }
  }
  return (
    <div className={cn('flex min-h-0 items-center justify-center', className)} aria-hidden>
      <svg
        viewBox="-101 -101 202 202"
        className="aspect-square h-auto max-h-full w-full max-w-full motion-safe:animate-pulse"
      >
        {wedges.map((d, i) => (
          <path key={i} d={d} className="fill-muted stroke-border" strokeWidth={0.4} />
        ))}
        <circle r={R0 - 1.2} className="fill-muted stroke-border" strokeWidth={0.6} />
      </svg>
    </div>
  );
}

/** The fan's own header: back, "Ancestors of …", the generations stepper. */
function FanHeaderSkeleton() {
  return (
    <div className="flex h-12 shrink-0 items-center gap-2 px-3">
      <Skeleton className="h-4 w-44 max-w-[50%]" />
      <span className="flex-1" />
      <div className="flex h-10 items-center gap-3 rounded-md border px-3 md:h-8">
        <Skeleton className="size-3.5 rounded-sm" />
        <Skeleton className="h-3.5 w-3" />
        <Skeleton className="size-3.5 rounded-sm" />
      </div>
    </div>
  );
}

/** Whole-view fallback for the fan: toolbar, header, rings, hint line. */
export function TreeFanSkeleton() {
  return (
    <div className="flex h-full min-h-[60vh] flex-col" aria-busy="true">
      <TreeToolbarSkeleton />
      <FanBodySkeleton />
    </div>
  );
}

/** Everything below the toolbar — for when the real toolbar is already up. */
export function FanBodySkeleton() {
  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-busy="true">
      <FanHeaderSkeleton />
      <FanRingsSkeleton className="flex-1 p-1 md:p-6" />
      <div className="flex shrink-0 justify-center px-3 pb-3 pt-1">
        <Skeleton className="h-3 w-56" />
      </div>
    </div>
  );
}
