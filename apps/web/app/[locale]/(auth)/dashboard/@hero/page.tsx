import { setRequestLocale } from 'next-intl/server';
import { getAuthContext } from '@/lib/auth/context';
import { getCachedLifeChart, getCachedTreeOverview } from '@/lib/cache/dashboard-overview';
import { getFamilyName } from '@/lib/cache/dashboard-heroes';
import { isDashboardV2Enabled } from '@/lib/flags/dashboard-v2';
import type { Locale } from '@/i18n/routing';
import { WelcomeCard } from '@/components/onboarding/welcome-card';
import { DashboardIntro, LifeChartSection } from '@/components/dashboard/tree-overview';

/**
 * The welcome card's "how to get started" actions (import, add a person) are
 * for a tree that is just starting. An empty tree gets the same actions from
 * EmptyDashboard in @primary; past this size the tree has clearly started.
 */
const WELCOME_MAX_PEOPLE = 10;

/**
 * @hero slot — the family's name, a one-line factual summary of the tree
 * and the two actions people come here for (open the tree, add a person),
 * then every life in the tree on one year axis, grouped by generation.
 *
 * Replaced the role-specific hero cards, stat tiles and quick-action tiles:
 * they repeated each other and the sidebar, and none of them said anything
 * about the family itself. Member management lives in the aside for owners;
 * the moderation queue stays in @primary/@secondary.
 */
export default async function HeroSlot({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (!isDashboardV2Enabled()) return null;

  const ctx = await getAuthContext();
  if (!ctx) return null;
  const [overview, familyName, lives] = await Promise.all([
    getCachedTreeOverview(ctx.dbFilename),
    getFamilyName(ctx.familyId),
    getCachedLifeChart(ctx.dbFilename, new Date().getUTCFullYear()),
  ]);
  const { chart, birthSpan } = lives;

  return (
    <div className="space-y-6">
      {ctx.role !== 'viewer' && overview.total > 0 && overview.total < WELCOME_MAX_PEOPLE && (
        <WelcomeCard familyId={ctx.familyId} />
      )}
      {overview.total > 0 && <DashboardIntro familyName={familyName} overview={overview} birthSpan={birthSpan} />}
      {overview.total > 0 && chart.generations.length > 0 && <LifeChartSection chart={chart} />}
    </div>
  );
}
