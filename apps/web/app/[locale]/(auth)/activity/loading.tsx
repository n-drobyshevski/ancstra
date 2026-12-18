import { Skeleton } from '@/components/ui/skeleton';
import { PagePadding } from '@/components/page-padding';
import { ActivityFeedSkeleton } from '@/components/skeletons/activity-feed-skeleton';

// Mirrors the page's three sections (header, stat band, feed) so the swap to
// streamed content doesn't shift the layout.
export default function ActivityLoading() {
  return (
    <PagePadding>
      <div className="space-y-6">
        <div className="space-y-2">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[68px] rounded-xl" />
          ))}
        </div>
        <ActivityFeedSkeleton />
      </div>
    </PagePadding>
  );
}
