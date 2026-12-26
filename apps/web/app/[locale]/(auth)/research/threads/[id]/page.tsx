import { Suspense } from 'react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { getThreadFeed, getThreadOverview } from '@ancstra/research';
import { PagePadding } from '@/components/page-padding';
import { textLink } from '@/components/research/shared/person-link';
import { ThreadSkeleton } from '@/components/research/threads/thread-skeletons';
import { ThreadView } from '@/components/research/threads/thread-view';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { requirePagePermission } from '@/lib/auth/page-guard';
import { getFamilyDb } from '@/lib/db';
import { encodeCursor } from '@/lib/research/timeline-cursor';

interface PageProps {
  params: Promise<{ id: string; locale: Locale }>;
}

async function Thread({ params }: PageProps) {
  const { id, locale } = await params;
  setRequestLocale(locale);
  const ctx = await requirePagePermission('ai:research');
  const db = await getFamilyDb(ctx.dbFilename);
  const thread = await getThreadOverview(db, id);
  if (!thread) {
    const t = await getTranslations('research.threads');
    return (
      <div className="mx-auto w-full max-w-5xl py-8">
        <h1 className="text-xl font-semibold">{t('notFoundTitle')}</h1>
        <p className="mt-1 mb-4 text-sm text-muted-foreground">{t('notFoundBody')}</p>
        <Link href="/research/threads" className={`${textLink} py-1 text-sm`}>{t('showAll')}</Link>
      </div>
    );
  }
  const feed = await getThreadFeed(db, id, { limit: 50 });
  // `key`: moving to another thread must not carry over drafts and loaded events.
  return <ThreadView key={id} thread={thread} timeline={{ events: feed.events, nextCursor: encodeCursor(feed.nextCursor) }} />;
}

export default function ThreadPage(props: PageProps) {
  return (
    <PagePadding>
      <Suspense fallback={<ThreadSkeleton />}><Thread {...props} /></Suspense>
    </PagePadding>
  );
}
