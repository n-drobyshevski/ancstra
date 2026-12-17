import { isDashboardV2Enabled } from '@/lib/flags/dashboard-v2';
import { PagePadding } from '@/components/page-padding';

/**
 * Dashboard layout — sync wrapper for parallel-route slots.
 *
 * No top-level awaits: the original v1 page.tsx had a deliberate comment
 * about avoiding them, and Next.js 16 cacheComponents prefers dynamic data
 * to live inside Suspense'd children rather than block layout rendering.
 *
 * Empty-tree collapse: handled inside @primary (which renders EmptyDashboard
 * full-width on its own). The 2-col grid stays mounted; @aside / @secondary
 * self-suppress to null when the tree is empty so the right column collapses
 * to whitespace. EmptyDashboard's centered design tolerates a narrow column.
 */
export default function DashboardLayout({
  children,
  hero,
  primary,
  aside,
  secondary,
}: LayoutProps<'/[locale]/dashboard'>) {
  if (!isDashboardV2Enabled()) {
    return <>{children}</>;
  }

  return (
    <>
      {/* Page-level affordances render unwrapped (FAB is position:fixed). */}
      {children}
      <PagePadding>
        <div className="mx-auto max-w-6xl space-y-8">
          {hero}
          {/* `grid-cols-1` is essential below `lg:`: it expands to
              `grid-template-columns: repeat(1, minmax(0, 1fr))`, which lets the
              `min-w-0 flex-1` chains inside rows (e.g. long Cyrillic surnames)
              actually shrink instead of forcing a horizontal scrollbar.
              On lg+ the narrow column is set off by a hairline rule rather
              than boxed in cards. */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="min-w-0">{primary}</div>
            <div className="min-w-0">{aside}</div>
          </div>
          {secondary}
        </div>
      </PagePadding>
    </>
  );
}
