import type { Metadata } from 'next';
import { Suspense } from 'react';
import { eq } from 'drizzle-orm';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { centralSchema } from '@ancstra/db';
import { getCentralDb } from '@/lib/db-singleton';
import { requirePagePermission } from '@/lib/auth/page-guard';
import { SettingsBlockSkeleton } from '@/components/skeletons/settings-page-skeleton';
import type { Locale } from '@/i18n/routing';
import { SettingsMobileHeader } from '@/components/settings/settings-mobile-header';
import { EditorDefaultsForm } from '@/components/settings/editor-defaults-form';

interface EditorDefaultsPageProps {
  params: Promise<{ locale: Locale }>;
}

export async function generateMetadata({
  params,
}: EditorDefaultsPageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({
    locale,
    namespace: 'settings.editorDefaults.page',
  });
  return { title: t('metadataTitle') };
}

async function EditorDefaultsContent() {
  // Editor+ tier — anyone who can create persons benefits from setting these.
  const ctx = await requirePagePermission('person:create');
  const db = await getCentralDb();

  const row = await db
    .select({
      defaultPrivacyLevel: centralSchema.familyRegistry.defaultPrivacyLevel,
      defaultGedcomExportMode: centralSchema.familyRegistry.defaultGedcomExportMode,
      defaultCitationStyle: centralSchema.familyRegistry.defaultCitationStyle,
    })
    .from(centralSchema.familyRegistry)
    .where(eq(centralSchema.familyRegistry.id, ctx.familyId))
    .get();

  const initial = {
    defaultPrivacyLevel: row?.defaultPrivacyLevel ?? 'private',
    defaultGedcomExportMode: row?.defaultGedcomExportMode ?? 'shareable',
    defaultCitationStyle: row?.defaultCitationStyle ?? 'evidence-explained',
  };

  return <EditorDefaultsForm initial={initial} />;
}

// The heading renders in the static shell; only the form waits on the family row.
export default async function EditorDefaultsPage({ params }: EditorDefaultsPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('settings.editorDefaults.page');
  const tNav = await getTranslations('settings.nav.items');

  return (
    <div className="space-y-6">
      <SettingsMobileHeader title={tNav('editorDefaults')} />
      <div>
        <h2 className="text-lg font-semibold">{t('heading')}</h2>
        <p className="text-sm text-muted-foreground max-w-2xl">
          {t('tagline')}
        </p>
      </div>
      <Suspense fallback={<SettingsBlockSkeleton className="h-[636px] md:h-[572px]" />}>
        <EditorDefaultsContent />
      </Suspense>
    </div>
  );
}
