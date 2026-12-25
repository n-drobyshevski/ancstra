import { isResearchPreviewOn } from '@/lib/research/preview';
import { setRequestLocale } from 'next-intl/server';
import { hasPermission } from '@ancstra/auth';
import { getAuthContext } from '@/lib/auth/context';
import { getCachedTreeOverview } from '@/lib/cache/dashboard-overview';
import { getCachedActivityFeed } from '@/lib/cache/activity';
import { getActivityVisibility, filterEntriesByVisibility } from '@/lib/activity-visibility';
import { redactActivityForRole } from '@/lib/activity-redaction';
import { getCachedFamilyHealthSummary } from '@/lib/cache/dashboard-heroes';
import { isDashboardV2Enabled } from '@/lib/flags/dashboard-v2';
import type { Locale } from '@/i18n/routing';
import { ContributionQueue } from '@/components/moderation/contribution-queue';
import { FactsheetsRecent } from '@/components/dashboard/factsheets-recent';
import { FeaturedAncestorCard } from '@/components/dashboard/featured-ancestor-card';
import {
  ActivitySection,
  CoverageSection,
  MembersLine,
} from '@/components/dashboard/tree-overview';

/**
 * @secondary slot — the quieter, full-width band at the bottom.
 *
 *   - Coverage (anyone who can edit — viewers can't act on it), recent
 *     activity, and for owners a one-line members summary.
 *   - Role extras below it: owner's contribution queue, an editor's recent
 *     factsheets, a viewer's featured ancestor.
 */
export default async function SecondarySlot({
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
  if (overview.total === 0) return null;

  const isOwner = ctx.role === 'owner';
  const [feed, health] = await Promise.all([
    getCachedActivityFeed(ctx.familyId, 10),
    isOwner ? getCachedFamilyHealthSummary(ctx.familyId) : Promise.resolve(null),
  ]);

  // The cached feed is role-agnostic: trim to what this role may see and
  // redact living people before anything reaches the client.
  const activityItems = await redactActivityForRole(
    filterEntriesByVisibility(
      feed.items.filter((i) => !i.metadata?.byPlatformAdmin),
      getActivityVisibility(ctx.role),
    ).slice(0, 5),
    ctx.role,
    ctx.dbFilename,
  );

  let extra: React.ReactNode = null;
  if (ctx.role === 'viewer') {
    extra = <FeaturedAncestorCard dbFilename={ctx.dbFilename} familyId={ctx.familyId} />;
  } else if (ctx.role === 'editor' && hasPermission(ctx.role, 'ai:research') && (await isResearchPreviewOn(ctx.userId))) {
    extra = <FactsheetsRecent dbFilename={ctx.dbFilename} />;
  } else if (isOwner && hasPermission(ctx.role, 'contributions:review')) {
    extra = (
      <div id="contribution-queue" className="scroll-mt-4">
        <ContributionQueue familyId={ctx.familyId} />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="grid grid-cols-1 gap-x-10 gap-y-8 border-t pt-6 md:grid-cols-2">
        {hasPermission(ctx.role, 'person:edit') && <CoverageSection overview={overview} />}
        <div className="space-y-8">
          {/* Platform-admin housekeeping isn't family news: keep it on /activity. */}
          <ActivitySection items={activityItems} />
          {health && <MembersLine total={health.totalMembers} pending={health.pendingInviteCount} />}
        </div>
      </div>
      {extra}
    </div>
  );
}
