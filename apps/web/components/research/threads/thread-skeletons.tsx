import { Skeleton } from '@/components/ui/skeleton';

export function ThreadListSkeleton() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4" aria-busy="true">
      <div className="flex justify-between"><Skeleton className="h-7 w-28" /><Skeleton className="h-8 w-28" /></div>
      <Skeleton className="h-11 w-full md:h-9" />
      <Skeleton className="h-8 w-full sm:max-w-xs" />
      <div className="divide-y divide-border rounded-lg border border-border">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="space-y-2 px-4 py-3.5"><Skeleton className="h-5 w-2/3" /><Skeleton className="h-4 w-1/3" /></div>
        ))}
      </div>
    </div>
  );
}

export function ThreadSkeleton() {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-6" aria-busy="true">
      <div className="space-y-3"><Skeleton className="h-4 w-20" /><Skeleton className="h-7 w-2/3" /><Skeleton className="h-4 w-1/3" /></div>
      <div className="grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="space-y-3"><Skeleton className="h-6 w-28" /><Skeleton className="h-24 w-full" /><Skeleton className="h-6 w-28" /><Skeleton className="h-40 w-full" /></div>
        <div className="space-y-3"><Skeleton className="h-4 w-24" /><Skeleton className="h-16 w-full" /><Skeleton className="h-4 w-24" /><Skeleton className="h-16 w-full" /></div>
      </div>
    </div>
  );
}
