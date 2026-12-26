import { Skeleton } from '@/components/ui/skeleton';

/** Same frame as the loaded page: title, tabs, then rows of a question, a line and two buttons. */
export function InboxSkeleton() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4" aria-busy="true">
      <Skeleton className="h-7 w-24" />
      <div className="flex h-11 items-center gap-5 border-b border-border md:h-9">
        {[8, 24, 16, 20].map((w) => <Skeleton key={w} className="h-4" style={{ width: `${w * 4}px` }} />)}
      </div>
      <div className="divide-y divide-border rounded-lg border border-border">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="space-y-3 px-4 py-4">
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
            <div className="flex gap-2">
              <Skeleton className="h-8 w-28" />
              <Skeleton className="h-8 w-20" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
