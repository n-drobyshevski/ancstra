import { Suspense } from 'react';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/routing';
import { requirePagePermission } from '@/lib/auth/page-guard';
import { MapPageClient } from '@/components/map/map-page-client';
import { MapSkeleton } from '@/components/map/map-skeleton';

export async function generateMetadata({ params }: { params: Promise<{ locale: Locale }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'map.page' });
  return { title: t('title'), description: t('description') };
}

export default function MapPage() {
  return (
    <Suspense fallback={<MapSkeleton />}>
      <MapPageContent />
    </Suspense>
  );
}

// The data comes through tRPC, which checks the role again and leaves out
// living people for viewers.
async function MapPageContent() {
  await requirePagePermission('tree:view');
  return <MapPageClient />;
}
