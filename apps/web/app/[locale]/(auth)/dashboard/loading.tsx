import { Skeleton } from '@/components/ui/skeleton';
import { PagePadding } from '@/components/page-padding';

/** Bar offsets for the placeholder timeline, earliest generation first. */
const BARS: { gen: number; left: string; width: string }[] = [
  { gen: 0, left: '8%', width: '78%' },
  { gen: 1, left: '38%', width: '48%' },
  { gen: 1, left: '38%', width: '48%' },
  { gen: 2, left: '62%', width: '24%' },
  { gen: 2, left: '64%', width: '22%' },
];

/**
 * Mirrors the dashboard: intro band, the lives-by-generation card, then
 * "where the tree stops" beside the 14-day calendar.
 */
export default function DashboardLoading() {
  return (
    <PagePadding>
      <div className="mx-auto max-w-6xl space-y-8" aria-busy="true">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b pb-5">
          <div className="space-y-2">
            <Skeleton className="h-7 w-56" />
            <Skeleton className="h-4 w-80 max-w-full" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-8 w-24" />
            <Skeleton className="h-8 w-28" />
          </div>
        </div>

        <div className="rounded-xl border bg-card p-5 sm:p-6">
          <Skeleton className="mb-6 h-4 w-40" />
          {BARS.map((b, i) => (
            <div key={i}>
              {(i === 0 || BARS[i - 1].gen !== b.gen) && <Skeleton className="mb-3 mt-2 h-3 w-24" />}
              <div className="grid grid-cols-1 items-center gap-2 py-2.5 sm:grid-cols-[13rem_1fr] sm:gap-0">
                <Skeleton className="h-3.5 w-40" />
                <div className="relative h-2.5">
                  <Skeleton className="absolute inset-y-0 rounded-full" style={{ left: b.left, width: b.width }} />
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="rounded-xl border bg-card p-5 sm:p-6">
            <Skeleton className="mb-2 h-4 w-40" />
            <Skeleton className="mb-5 h-3.5 w-80 max-w-full" />
            <div className="flex flex-wrap gap-8">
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
          <div className="rounded-xl border bg-card p-5 sm:p-6">
            <Skeleton className="mb-4 h-4 w-28" />
            <div className="grid grid-cols-7 gap-1">
              {Array.from({ length: 14 }).map((_, i) => <Skeleton key={i} className="h-10" />)}
            </div>
            <Skeleton className="mt-4 h-3.5 w-full" />
          </div>
        </div>
      </div>
    </PagePadding>
  );
}
