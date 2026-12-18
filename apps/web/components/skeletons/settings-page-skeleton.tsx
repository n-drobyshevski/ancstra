import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

/**
 * Placeholders for settings pages while their data streams in. Each page
 * passes block heights measured from its loaded content (phone, then `md:`),
 * so the real content replaces them without shifting what's below.
 */

/** A card-shaped block: border, title bar and one line of description. */
export function SettingsBlockSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn('space-y-3 rounded-xl border bg-card p-6', className)} aria-hidden>
      <Skeleton className="h-5 w-40" />
      <Skeleton className="h-4 w-2/3 max-w-md" />
    </div>
  );
}

/** The page heading and tagline (48px on desktop, 68px when the tagline wraps on phones). */
export function SettingsHeadingSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn('space-y-2', className)} aria-hidden>
      <Skeleton className="h-6 w-40" />
      <Skeleton className="h-4 w-72 max-w-full" />
    </div>
  );
}

/**
 * A whole page: the phone back-link row, then `blocks` in order. A block is
 * `'heading'` or the Tailwind height classes of a card, e.g.
 * `h-[216px] md:h-[144px]`.
 */
export function SettingsPageSkeleton({
  blocks,
  headingClassName = 'min-h-12',
  className,
}: {
  blocks: string[];
  /** Heading height; taglines that wrap on phones need `min-h-[68px] md:min-h-12`. */
  headingClassName?: string;
  className?: string;
}) {
  return (
    <div className={cn('space-y-6', className)} aria-busy="true">
      <div className="h-5 md:hidden" aria-hidden />
      {blocks.map((b, i) =>
        b === 'heading' ? (
          <SettingsHeadingSkeleton key={i} className={headingClassName} />
        ) : (
          <SettingsBlockSkeleton key={i} className={b} />
        ),
      )}
    </div>
  );
}

/** The /settings landing page: section list on phones, heading and card grid on desktop. */
export function SettingsIndexSkeleton() {
  return (
    <div aria-busy="true">
      <div className="space-y-6 md:hidden" aria-hidden>
        {[3, 2, 3].map((rows, s) => (
          <div key={s} className="space-y-2">
            <Skeleton className="mx-1 h-3 w-20" />
            <div className="divide-y divide-border overflow-hidden rounded-lg border">
              {Array.from({ length: rows }).map((_, i) => (
                <div key={i} className="flex items-center gap-3 px-4 py-3">
                  <Skeleton className="size-8 rounded-md" />
                  <div className="flex-1 space-y-1.5">
                    <Skeleton className="h-3.5 w-28" />
                    <Skeleton className="h-3 w-44" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="hidden space-y-8 md:block" aria-hidden>
        <div className="space-y-2">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex h-[150px] flex-col gap-3 rounded-xl border bg-card p-5">
              <Skeleton className="size-10 rounded-lg" />
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3.5 w-full" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
