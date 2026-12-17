import { setRequestLocale } from 'next-intl/server';
import { hasPermission } from '@ancstra/auth';
import { getAuthContext } from '@/lib/auth/context';
import { getCachedFrontier, getCachedTreeOverview } from '@/lib/cache/dashboard-overview';
import { isDashboardV2Enabled } from '@/lib/flags/dashboard-v2';
import type { Locale } from '@/i18n/routing';
import { EmptyDashboard } from '@/components/dashboard/empty-dashboard';
import { ContributionQueue } from '@/components/moderation/contribution-queue';
import { FrontierSection } from '@/components/dashboard/tree-overview';

/**
 * @primary slot — what to do next.
 *
 *   - Empty tree (any role) → EmptyDashboard.
 *   - Admin with `contributions:review` → their review queue first.
 *   - "Where the tree stops": people with fewer than two recorded parents,
 *     earliest-born first, each drawn with empty parent slots to fill.
 */
export default async function PrimarySlot({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (!isDashboardV2Enabled()) return null;

  const ctx = await getAuthContext();
  if (!ctx) return null;
  const overview = await getCachedTreeOverview(ctx.dbFilename);

  if (overview.total === 0) {
    return <EmptyDashboard />;
  }

  const frontier = await getCachedFrontier(ctx.dbFilename, 4);
  const showQueueHere = ctx.role === 'admin' && hasPermission(ctx.role, 'contributions:review');

  return (
    <div className="space-y-6">
      {showQueueHere && (
        <div id="contribution-queue" className="scroll-mt-4">
          <ContributionQueue familyId={ctx.familyId} />
        </div>
      )}
      <FrontierSection frontier={frontier} canEdit={hasPermission(ctx.role, 'family:create')} />
    </div>
  );
}
