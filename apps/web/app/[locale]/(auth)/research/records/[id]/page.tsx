import { Suspense } from 'react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { getRecordView } from '@ancstra/research';
import { PagePadding } from '@/components/page-padding';
import { RecordView } from '@/components/research/records/record-view';
import { textLink } from '@/components/research/shared/person-link';
import { ThreadSkeleton } from '@/components/research/threads/thread-skeletons';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { requirePagePermission } from '@/lib/auth/page-guard';
import { getFamilyDb } from '@/lib/db';
import { recordText } from '@/lib/research/record-fact';

interface PageProps {
  params: Promise<{ id: string; locale: Locale }>;
}

async function Record({ params }: PageProps) {
  const { id, locale } = await params;
  setRequestLocale(locale);
  const ctx = await requirePagePermission('ai:research');
  const record = await getRecordView(await getFamilyDb(ctx.dbFilename), id);
  if (!record) {
    const t = await getTranslations('research.records');
    return (
      <div className="mx-auto w-full max-w-5xl py-8">
        <h1 className="text-xl font-semibold">{t('notFoundTitle')}</h1>
        <p className="mt-1 mb-4 text-sm text-muted-foreground">{t('notFoundBody')}</p>
        <Link href="/research/records" className={`${textLink} py-1 text-sm`}>{t('showAll')}</Link>
      </div>
    );
  }
  return <RecordView key={id} record={{ ...record, text: recordText(record.text) }} />;
}

export default function RecordPage(props: PageProps) {
  return (
    <PagePadding>
      <Suspense fallback={<ThreadSkeleton />}><Record {...props} /></Suspense>
    </PagePadding>
  );
}
