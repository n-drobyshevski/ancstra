import { setRequestLocale } from 'next-intl/server';
import { getAuthContext } from '@/lib/auth/context';
import {
  getCachedTreeOverview,
  getCachedUpcomingAnniversaries,
} from '@/lib/cache/dashboard-overview';
import { getCachedTreeData } from '@/lib/cache/tree';
import { isDayPreciseDate } from '@/lib/dashboard/overview';
import { parseYear } from '@/lib/dashboard/lives';
import { isDashboardV2Enabled } from '@/lib/flags/dashboard-v2';
import type { Locale } from '@/i18n/routing';
import { ComingUpSection } from '@/components/dashboard/tree-overview';

const ANNIVERSARY_WINDOW_DAYS = 14;

/**
 * @aside slot — the next two weeks as a calendar strip, with birth and death
 * anniversaries marked. When nothing falls in the window and most birth
 * dates are year-only, it says so: those can never appear here.
 */
export default async function AsideSlot({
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

  // Calendar day in UTC; the cache key rolls over with it.
  const todayIso = new Date().toISOString().slice(0, 10);
  const [anniversaries, treeData] = await Promise.all([
    getCachedUpcomingAnniversaries(ctx.dbFilename, todayIso, ANNIVERSARY_WINDOW_DAYS),
    getCachedTreeData(ctx.dbFilename),
  ]);

  let totalBirths = 0;
  let yearOnlyBirths = 0;
  for (const p of treeData.persons) {
    if (!parseYear(p.birthDate)) continue;
    totalBirths++;
    if (!isDayPreciseDate(p.birthDate)) yearOnlyBirths++;
  }

  return (
    <ComingUpSection
      anniversaries={anniversaries}
      todayIso={todayIso}
      days={ANNIVERSARY_WINDOW_DAYS}
      yearOnlyBirths={yearOnlyBirths}
      totalBirths={totalBirths}
    />
  );
}
