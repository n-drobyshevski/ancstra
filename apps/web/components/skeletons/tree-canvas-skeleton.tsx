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
      {/* Phones: mirrors MobileViewBar (h-12) — the round search field, the
          Tree/Fan/List switch and the ⋮ menu, at their real sizes. */}
      <div className="flex h-12 shrink-0 items-center gap-1.5 border-b border-border bg-background px-2 md:hidden">
        <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full border bg-muted/50 px-3.5">
          <Skeleton className="size-4 shrink-0 rounded-full" />
          <Skeleton className="h-3 w-20" />
        </div>
        <div className="flex shrink-0 rounded-lg bg-muted p-0.5">
          <span className="h-9 w-12 rounded-md bg-background shadow-sm" />
          <span className="h-9 w-10" />
          <span className="h-9 w-10" />
        </div>
        <span className="flex size-10 shrink-0 items-center justify-center" aria-hidden>
          <Skeleton className="h-4 w-1 rounded-full" />
        </span>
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

/** Phone tree card placeholder: the compact person-node (120×64, left
 *  stripe, three centred lines). */
function CompactCardSkeleton() {
  return (
    <div className="relative flex h-16 w-[120px] shrink-0 flex-col items-center justify-center gap-1.5 overflow-hidden rounded-md border bg-card pl-[9px] pr-1.5">
      <span className="absolute inset-y-0 left-0 w-[3px] bg-muted" aria-hidden />
      <Skeleton className="h-2.5 w-14" />
      <Skeleton className="h-2 w-16" />
      <Skeleton className="h-2 w-12" />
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
        {/* Phones: compact cards at the canvas's opening zoom (0.75), a
            couple over three children. Couple = 120 + 16 + 120; children =
            3 × 120 + 2 × 24 = 408, so the bus runs 60 → 348. */}
        <div className="absolute inset-0 flex scale-75 flex-col items-center justify-center md:hidden">
          <div className="flex items-center">
            <CompactCardSkeleton />
            <span className="h-px w-4 bg-border" aria-hidden />
            <CompactCardSkeleton />
          </div>
          <span className="h-7 w-px bg-border" aria-hidden />
          <div className="relative h-7 w-[408px]" aria-hidden>
            <span className="absolute left-[60px] right-[60px] top-0 h-px bg-border" />
            <span className="absolute left-[60px] top-0 h-full w-px bg-border" />
            <span className="absolute left-1/2 top-0 h-full w-px bg-border" />
            <span className="absolute right-[60px] top-0 h-full w-px bg-border" />
          </div>
          <div className="flex gap-6">
            <CompactCardSkeleton />
            <CompactCardSkeleton />
            <CompactCardSkeleton />
          </div>
        </div>
        {/* Phones: the zoom in / zoom out / fit frame React Flow draws at the
            bottom left (15px panel margin, 44px buttons). */}
        <div
          className="absolute bottom-[15px] left-[15px] flex w-[46px] flex-col divide-y overflow-hidden rounded-lg border bg-card shadow-sm md:hidden"
          aria-hidden
        >
          {[0, 1, 2].map((i) => (
            <span key={i} className="flex size-11 items-center justify-center">
              <Skeleton className="size-4 rounded-sm" />
            </span>
          ))}
        </div>
        <div className="absolute inset-0 hidden flex-col items-center justify-center md:flex md:scale-90 lg:scale-100">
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
