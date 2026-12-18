import { Skeleton } from '@/components/ui/skeleton';

// Name and second-line widths, varied so the rows read as names, not bars.
const ROWS = [
  ['62%', '44%'], ['54%', '38%'], ['70%', '46%'], ['48%', '30%'],
  ['66%', '42%'], ['58%', '36%'], ['52%', '40%'], ['64%', '34%'],
] as const;

/**
 * Same boxes as the streamed list, at the same sizes, so nothing moves when
 * the data arrives. Phones: search with filter and sort buttons, the count
 * row, then hairline rows with the sex edge. Desktop: toolbar and table.
 */
export function PersonsTableSkeleton() {
  return (
    <div className="min-w-0 space-y-3" aria-busy aria-label="Loading people">
      {/* Phones */}
      <div className="space-y-3 md:hidden">
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Skeleton className="h-11 flex-1 rounded-md" />
            <Skeleton className="size-11 shrink-0 rounded-md" />
            <Skeleton className="size-11 shrink-0 rounded-md" />
          </div>
          <div className="flex h-9 items-center justify-between">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-4 w-12" />
          </div>
        </div>
        <ul className="-mx-3 divide-y border-y sm:-mx-4">
          {ROWS.map(([name, line], i) => (
            <li key={i} className="flex min-h-16 items-stretch gap-3 px-4 py-2.5">
              <Skeleton className="w-1 shrink-0 self-stretch rounded-full" />
              <div className="flex min-w-0 flex-1 flex-col justify-center gap-2 py-0.5">
                <Skeleton className="h-4" style={{ width: name }} />
                <Skeleton className="h-3" style={{ width: line }} />
              </div>
            </li>
          ))}
        </ul>
      </div>

      {/* Desktop */}
      <div className="hidden space-y-3 md:block">
        <div className="flex items-center gap-2">
          <Skeleton className="h-9 w-full max-w-sm" />
          <Skeleton className="ml-auto h-4 w-20" />
          <Skeleton className="h-9 w-28" />
        </div>
        <div className="rounded-md border">
          <div className="flex gap-4 border-b px-4 py-3">
            <Skeleton className="size-4" />
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-4 w-24" />
            <Skeleton className="hidden h-4 w-20 lg:block" />
          </div>
          <div className="divide-y">
            {Array.from({ length: 10 }).map((_, i) => (
              <div key={i} className="flex items-center gap-4 px-4 py-3">
                <Skeleton className="size-4" />
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-4 w-28" />
                <Skeleton className="hidden h-4 w-16 lg:block" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
