import { Skeleton } from '@/components/ui/skeleton';

/**
 * Loading placeholders for the dashboard's parallel-route slots. Each slot
 * streams on its own, so each gets a placeholder shaped like the section it
 * renders — one page-wide skeleton per slot would stack five copies of the
 * whole page while data loads.
 */

/** Bar offsets for the placeholder timeline, earliest generation first. */
const BARS: { gen: number; left: string; width: string }[] = [
  { gen: 0, left: '8%', width: '78%' },
  { gen: 1, left: '38%', width: '48%' },
  { gen: 1, left: '38%', width: '48%' },
  { gen: 2, left: '62%', width: '24%' },
  { gen: 2, left: '64%', width: '22%' },
];

/** @hero: intro band and the lives-by-generation card. */
export function HeroSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b pb-4 md:pb-5">
        <div className="space-y-2">
          <Skeleton className="h-6 w-56 md:h-7" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <div className="hidden gap-2 md:flex">
          <Skeleton className="h-8 w-24" />
          <Skeleton className="h-8 w-28" />
        </div>
      </div>

      <div className="rounded-xl border bg-card p-4 sm:p-6">
        <Skeleton className="mb-6 h-4 w-40" />
        {BARS.map((b, i) => (
          <div key={i} className={i === 2 || i === 4 ? 'max-sm:hidden' : undefined}>
            {(i === 0 || BARS[i - 1].gen !== b.gen) && <Skeleton className="mb-3 mt-2 h-3 w-24" />}
            <div className="grid grid-cols-1 items-center gap-2 py-2 sm:grid-cols-[13rem_1fr] sm:gap-0 sm:py-2.5">
              <Skeleton className="h-3.5 w-40" />
              <div className="relative h-2.5">
                <Skeleton className="absolute inset-y-0 rounded-full" style={{ left: b.left, width: b.width }} />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** @primary: "where the tree stops". */
export function FrontierSkeleton() {
  return (
    <div className="rounded-xl border bg-card p-4 sm:p-6" aria-busy="true">
      <Skeleton className="mb-2 h-4 w-40" />
      <Skeleton className="mb-5 h-3.5 w-80 max-w-full" />
      <div className="space-y-2 sm:hidden">
        {[0, 1, 2].map((i) => <Skeleton key={i} className="h-14 w-full" />)}
      </div>
      <div className="hidden flex-wrap gap-8 sm:flex">
        {[0, 1].map((i) => (
          <div key={i} className="w-56 space-y-6">
            <div className="flex gap-2.5">
              <Skeleton className="h-11 flex-1" />
              <Skeleton className="h-11 flex-1" />
            </div>
            <Skeleton className="h-14 w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** @aside: the 14-day calendar strip. */
export function ComingUpSkeleton() {
  return (
    <div className="rounded-xl border bg-card p-4 sm:p-6" aria-busy="true">
      <Skeleton className="mb-4 h-4 w-28" />
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: 14 }).map((_, i) => <Skeleton key={i} className="h-11" />)}
      </div>
      <Skeleton className="mt-4 h-3.5 w-full" />
    </div>
  );
}

/** @secondary: coverage meters beside recent activity. */
export function SecondarySkeleton() {
  return (
    <div className="grid grid-cols-1 gap-x-10 gap-y-8 border-t pt-6 md:grid-cols-2" aria-busy="true">
      {[0, 1].map((col) => (
        <div key={col} className="space-y-3">
          <Skeleton className="h-4 w-28" />
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-3.5 w-full" />)}
        </div>
      ))}
    </div>
  );
}
