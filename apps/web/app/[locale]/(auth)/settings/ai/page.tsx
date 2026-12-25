import { Suspense } from 'react';
import { Link } from '@/i18n/navigation';
import { FlaskConical } from 'lucide-react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { resolveExperimentalState } from '@ancstra/auth/experimental';
import type { Locale } from '@/i18n/routing';
import { AiBudgetSettings } from '@/components/settings/ai-budget-settings';
import { SettingsMobileHeader } from '@/components/settings/settings-mobile-header';
import { Card, CardContent } from '@/components/ui/card';
import { requirePagePermission } from '@/lib/auth/page-guard';
import { getFamilyDb } from '@/lib/db';
import { getAiBudget } from '@/lib/settings/server-data';
import { getCentralDb } from '@/lib/db-singleton';
import { SettingsBlockSkeleton } from '@/components/skeletons/settings-page-skeleton';

interface AiSettingsPageProps {
  params: Promise<{ locale: Locale }>;
}

async function AiSettingsContent({ locale }: { locale: Locale }) {
  setRequestLocale(locale);
  // Owner-only: AI budget configuration is part of family settings.
  const ctx = await requirePagePermission('settings:manage');
  const tNotice = await getTranslations('settings.ai.notice');

  const [db, familyDb] = await Promise.all([getCentralDb(), getFamilyDb(ctx.dbFilename)]);
  const [experimental, budget] = await Promise.all([
    resolveExperimentalState(db, ctx.userId),
    getAiBudget(db, familyDb, ctx.familyId),
  ]);
  const userHasNoAiAccess = !experimental.isEnabled('biography')
    && !experimental.isEnabled('researchChat')
    && !experimental.isEnabled('historicalContext');

  return (
    <>
      {userHasNoAiAccess && (
        <Card className="bg-status-warning-bg border-status-warning-text/20">
          <CardContent className="flex flex-row items-start gap-3 pt-6">
            <FlaskConical className="size-5 text-status-warning-text mt-0.5 shrink-0" aria-hidden="true" />
            <div className="flex-1">
              <p className="font-medium text-status-warning-text">{tNotice('title')}</p>
              <p className="text-sm text-status-warning-text/80 mt-1">{tNotice('body')}</p>
              <Link
                href="/settings/labs"
                className="inline-block mt-2 text-sm font-medium underline text-status-warning-text"
              >
                {tNotice('linkLabel')} →
              </Link>
            </div>
          </CardContent>
        </Card>
      )}
      <AiBudgetSettings initial={budget} />
    </>
  );
}

// The heading needs no data, so it renders in the static shell and shows on
// the click; only the budget card waits.
export default async function AiSettingsPage({ params }: AiSettingsPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('settings.ai.page');
  const tNav = await getTranslations('settings.nav.items');
  return (
    <div className="space-y-6">
      <SettingsMobileHeader title={tNav('ai')} />
      <div>
        <h2 className="text-lg font-semibold">{t('heading')}</h2>
        <p className="text-sm text-muted-foreground">
          {t('tagline')}
        </p>
      </div>
      <Suspense fallback={<SettingsBlockSkeleton className="h-[496px] md:h-[370px]" />}>
        <AiSettingsContent locale={locale} />
      </Suspense>
    </div>
  );
}
