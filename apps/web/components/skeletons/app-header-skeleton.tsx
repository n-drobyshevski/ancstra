import { Skeleton } from '@/components/ui/skeleton';

export function AppHeaderSkeleton() {
  // Mirrors app-header.tsx: sidebar trigger, family switcher / page title,
  // search, language + theme (sm+), avatar. Same sizes to avoid layout shift.
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
      <Skeleton className="-ml-1 size-7 rounded-md" />
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <Skeleton className="size-5 rounded-[5px]" />
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-4 w-16 max-sm:hidden" />
      </div>
      <Skeleton className="h-8 w-44 rounded-md max-sm:size-9" />
      <Skeleton className="size-8 rounded-md max-sm:hidden" />
      <Skeleton className="size-8 rounded-md max-sm:hidden" />
      <Skeleton className="size-8 rounded-full" />
    </header>
  );
}
