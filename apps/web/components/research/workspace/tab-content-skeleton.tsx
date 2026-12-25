import { Skeleton } from '@/components/ui/skeleton';

/** Shown for the moment a research tab's code is still downloading. */
export function TabContentSkeleton() {
  return (
    <div className="space-y-3" aria-busy>
      <Skeleton className="h-5 w-40" />
      <Skeleton className="h-24 w-full rounded-xl" />
      <Skeleton className="h-24 w-full rounded-xl" />
    </div>
  );
}
