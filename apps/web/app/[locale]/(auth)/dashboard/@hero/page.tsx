import { setRequestLocale } from 'next-intl/server';
import { getAuthContext } from '@/lib/auth/context';
import { getCachedTreeOverview } from '@/lib/cache/dashboard-overview';
import { getCachedTreeData } from '@/lib/cache/tree';
import { buildLifeChart, parseYear } from '@/lib/dashboard/lives';
import { getFamilyName } from '@/lib/cache/dashboard-heroes';
import { isDashboardV2Enabled } from '@/lib/flags/dashboard-v2';
import type { Locale } from '@/i18n/routing';
import { WelcomeCard } from '@/components/onboarding/welcome-card';
import { DashboardIntro, LifeChartSection } from '@/components/dashboard/tree-overview';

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
  const [overview, familyName, treeData] = await Promise.all([
    getCachedTreeOverview(ctx.dbFilename),
    getFamilyName(ctx.familyId),
    getCachedTreeData(ctx.dbFilename),
  ]);
  const chart = overview.total > 0
    ? buildLifeChart(treeData, new Date().getUTCFullYear())
    : null;
  const births = treeData.persons.map((p) => parseYear(p.birthDate)?.year).filter((y): y is number => y != null);
  const birthSpan = births.length > 0 ? { from: Math.min(...births), to: Math.max(...births) } : null;

  return (
    <div className="space-y-6">
      {ctx.role !== 'viewer' && <WelcomeCard familyId={ctx.familyId} />}
      {overview.total > 0 && <DashboardIntro familyName={familyName} overview={overview} birthSpan={birthSpan} />}
      {chart && chart.generations.length > 0 && <LifeChartSection chart={chart} />}
    </div>
  );
}
