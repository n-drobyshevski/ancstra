import { Skeleton } from '@/components/ui/skeleton';
import { MAP_THEME_CLASS } from '@/lib/map/basemap';
import { cn } from '@/lib/utils';

/** Same frame as the page: filter bar, map with its years, and the list beside it (under it on phones). */
export function MapSkeleton() {
  return (
    <div className="flex h-full min-h-[60vh] flex-col contain-size" aria-busy="true">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b bg-background px-3 md:h-[45px] md:px-4">
        {['w-16', 'w-20', 'w-16', 'w-28'].map((w, i) => (
          <Skeleton key={i} className={`h-7 rounded-md ${w}`} />
        ))}
      </div>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className={cn(MAP_THEME_CLASS, 'flex min-h-0 flex-1 flex-col bg-muted')}>
          <div className="mt-auto h-14 border-t bg-card md:h-[4.5rem]" />
        </div>
        <div className="h-[45%] space-y-3 border-t p-4 md:h-auto md:w-80 md:border-l md:border-t-0">
          <Skeleton className="h-8 w-full rounded-lg" />
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-10 w-full rounded-md" />
          ))}
        </div>
      </div>
    </div>
  );
}
