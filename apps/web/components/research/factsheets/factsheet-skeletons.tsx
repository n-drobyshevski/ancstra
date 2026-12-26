import { Skeleton } from '@/components/ui/skeleton';

export function FactsheetSkeleton() {
  return (
    <div className="max-w-3xl space-y-8" aria-busy="true">
      <div className="space-y-3">
        <div className="flex justify-between gap-4"><Skeleton className="h-7 w-1/2" /><Skeleton className="h-8 w-28" /></div>
        <Skeleton className="h-4 w-1/3" />
      </div>
      <div className="space-y-3">
        <Skeleton className="h-6 w-20" />
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-14 w-full" />)}
      </div>
      <div className="space-y-3"><Skeleton className="h-6 w-40" /><Skeleton className="h-10 w-full" /></div>
    </div>
  );
}

export function FactsheetsSkeleton() {
  return (
    <div className="mx-auto grid w-full max-w-6xl gap-x-10 md:grid-cols-[18rem_minmax(0,1fr)]">
      <div className="space-y-3" aria-busy="true">
        <div className="flex justify-between"><Skeleton className="h-7 w-28" /><Skeleton className="h-8 w-28" /></div>
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-28" />
        <div className="divide-y divide-border rounded-lg border border-border">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="space-y-2 px-3 py-2.5"><Skeleton className="h-4 w-3/4" /><Skeleton className="h-3 w-1/3" /></div>
          ))}
        </div>
      </div>
      <div className="max-md:hidden"><FactsheetSkeleton /></div>
    </div>
  );
}
