import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * The person page while it loads, box for box: back link (phones only),
 * avatar with name and dates, the tab row, then the Record tab's
 * Vitals and Family cards and the delete row. Built from the same Card parts
 * with the same paddings as the real page, so nothing jumps when it arrives.
 */
export function WorkspaceShellSkeleton() {
  return (
    <div className="space-y-3 md:space-y-6" aria-busy>
      {/* Header */}
      <div className="space-y-3 pb-1 md:pb-2">
        {/* Phones: the back link. Desktop puts the trail in the app header. */}
        <div className="flex h-9 items-center md:hidden">
          <Skeleton className="h-4 w-16" />
        </div>
        <div className="flex items-center gap-3">
          <Skeleton className="size-12 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-6 w-3/5 max-w-64 md:h-7" />
            <Skeleton className="h-4 w-2/5 max-w-40" />
            <Skeleton className="h-3 w-1/3 max-w-32" />
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex h-11 items-center gap-6 border-b px-3">
        <Skeleton className="h-4 w-16" />
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-4 w-12" />
      </div>

      {/* Record tab */}
      <div className="grid gap-4 md:gap-6 lg:grid-cols-2 lg:items-start">
        <Card className="gap-4 py-4 md:gap-6 md:py-6">
          <CardHeader className="flex flex-row items-center justify-between px-4 md:px-6">
            <Skeleton className="h-5 w-24" />
            <Skeleton className="h-4 w-16" />
          </CardHeader>
          <CardContent className="divide-y px-4 md:px-6">
            {['w-36', 'w-20', 'w-16'].map((w, i) => (
              <div key={i} className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 py-3 first:pt-0">
                <Skeleton className="h-4 w-16" />
                <Skeleton className={`h-4 ${w}`} />
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="gap-4 py-4 md:gap-6 md:py-6 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <CardHeader className="px-4 md:px-6">
            <Skeleton className="h-5 w-20" />
          </CardHeader>
          <CardContent className="space-y-5 px-4 md:px-6">
            {[1, 2, 0].map((rows, i) => (
              <div key={i} className="space-y-1">
                <div className="flex h-9 items-center gap-2">
                  <Skeleton className="size-4" />
                  <Skeleton className="h-4 w-20" />
                  <Skeleton className="ml-auto h-4 w-14" />
                </div>
                {rows === 0 ? (
                  <Skeleton className="ml-6 h-4 w-32" />
                ) : (
                  Array.from({ length: rows }).map((_, j) => (
                    <div key={j} className="flex min-h-12 items-stretch gap-3 py-1.5">
                      <Skeleton className="my-0.5 w-1 shrink-0 rounded-full" />
                      <div className="flex flex-1 flex-col justify-center gap-1.5">
                        <Skeleton className="h-4 w-2/5" />
                        <Skeleton className="h-3 w-1/4" />
                      </div>
                    </div>
                  ))
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
