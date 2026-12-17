import { Skeleton } from '@/components/ui/skeleton';

/**
 * Mirrors the real tree toolbar (tree-toolbar.tsx): a full-width strip with a
 * bottom border, 28px controls, view switch + actions on the left, search /
 * highlight / filters on the right. Same height, so nothing jumps when the
 * real toolbar mounts.
 */
export function TreeToolbarSkeleton() {
  return (
    <>
      {/* Phones: mirrors MobileViewBar — page title, Canvas/Table switch, menu. */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-border bg-background px-3 md:hidden">
        <Skeleton className="h-4 w-24" />
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-32 rounded-lg" />
          <Skeleton className="size-8 rounded-md" />
        </div>
      </div>
      <DesktopToolbarSkeleton />
    </>
  );
}

function DesktopToolbarSkeleton() {
  return (
    <div className="hidden h-[45px] shrink-0 items-center justify-between gap-3 border-b border-border bg-background px-4 md:flex">
      <div className="flex items-center gap-1.5">
        <Skeleton className="h-7 w-[7.5rem] rounded-md" />
        <span className="mx-0.5 h-5 w-px bg-border" aria-hidden />
        <Skeleton className="h-7 w-24 rounded-md" />
        <span className="mx-0.5 h-5 w-px bg-border" aria-hidden />
        <Skeleton className="h-7 w-12 rounded-md" />
        <Skeleton className="h-7 w-16 rounded-md" />
      </div>
      <div className="flex items-center gap-1.5">
        <Skeleton className="hidden h-7 w-28 rounded-md lg:block" />
        <Skeleton className="hidden h-7 w-24 rounded-md sm:block" />
        <Skeleton className="h-7 w-20 rounded-md" />
      </div>
    </div>
  );
}

/** A tree card placeholder: same footprint and left stripe as person-node. */
function CardSkeleton({ className }: { className?: string }) {
  return (
    <div className={`flex h-[70px] w-[240px] shrink-0 overflow-hidden rounded-md border bg-card ${className ?? ''}`}>
      <span className="w-[3px] bg-muted" aria-hidden />
      <div className="flex flex-1 flex-col justify-center gap-2 px-3">
        <Skeleton className="h-3.5 w-36" />
        <Skeleton className="h-3 w-20" />
      </div>
    </div>
  );
}

/**
 * Tree route fallback (canvas view). Full-bleed like the real canvas — no
 * outer padding or framed box — on the same dotted background, with three
 * generations of card placeholders joined by the same elbow lines the tree
 * draws, so the first paint already reads as "a family tree is loading".
 */
export function TreeCanvasSkeleton() {
  return (
    <div className="flex h-full min-h-[60vh] flex-col" aria-busy="true">
      <TreeToolbarSkeleton />
      <div
        className="relative flex-1 overflow-hidden"
        style={{
          backgroundImage: 'radial-gradient(var(--color-border) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      >
        {/* Geometry: cards are 240px wide. Parent couple = 240 + 40 + 240.
            Children row = 240 + 80 + 240 = 560, so the bus runs from the
            first child's centre (120) to the second's (440) and the trunk
            drops from the couple's centre — all on the page's centre line. */}
        <div className="absolute inset-0 flex scale-[0.6] flex-col items-center justify-center sm:scale-90 lg:scale-100">
          <div className="flex items-center">
            <CardSkeleton />
            <span className="h-px w-10 bg-border" aria-hidden />
            <CardSkeleton />
          </div>
          <span className="h-10 w-px bg-border" aria-hidden />
          <div className="relative h-10 w-[560px]" aria-hidden>
            <span className="absolute left-[120px] right-[120px] top-0 h-px bg-border" />
            <span className="absolute left-[120px] top-0 h-full w-px bg-border" />
            <span className="absolute right-[120px] top-0 h-full w-px bg-border" />
          </div>
          <div className="flex gap-20">
            <CardSkeleton />
            <CardSkeleton />
          </div>
        </div>
      </div>
    </div>
  );
}
