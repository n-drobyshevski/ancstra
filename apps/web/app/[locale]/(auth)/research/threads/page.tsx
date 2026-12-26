import { Suspense } from 'react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { listThreadsWithCounts, type ThreadStatus } from '@ancstra/research';
import { PagePadding } from '@/components/page-padding';
import { FilterTabs } from '@/components/research/shared/filter-tabs';
import { textLink } from '@/components/research/shared/person-link';
import { UrlSearch } from '@/components/research/shared/url-search';
import { NewThreadButton } from '@/components/research/threads/new-thread-button';
import { ThreadList } from '@/components/research/threads/thread-list';
import { ThreadListSkeleton } from '@/components/research/threads/thread-skeletons';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { requirePagePermission } from '@/lib/auth/page-guard';
import { getFamilyDb } from '@/lib/db';

const STATUSES: ThreadStatus[] = ['active', 'paused', 'resolved', 'abandoned'];

interface PageProps {
  params: Promise<{ locale: Locale }>;
  searchParams: Promise<{ q?: string; status?: string }>;
}

async function Threads({ params, searchParams }: PageProps) {
  const [{ locale }, { q = '', status: wanted }] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const ctx = await requirePagePermission('ai:research');
  const [db, t, ts] = await Promise.all([
    getFamilyDb(ctx.dbFilename), getTranslations('research.threads'), getTranslations('research.threads.filter'),
  ]);

  const everything = await listThreadsWithCounts(db);
  const query = q.trim();
  const needle = query.toLocaleLowerCase(locale);
  const matching = needle ? everything.filter((x) => x.title.toLocaleLowerCase(locale).includes(needle)) : everything;
  const status = STATUSES.find((s) => s === wanted);
  const shown = status ? matching.filter((x) => x.status === status) : matching;

  const href = (next?: ThreadStatus) => {
    const p = new URLSearchParams();
    if (next) p.set('status', next);
    if (query) p.set('q', query);
    return p.size > 0 ? `/research/threads?${p}` : '/research/threads';
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <div className="flex items-start justify-between gap-4">
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <NewThreadButton />
      </div>
      {everything.length === 0
        ? (
          <div className="max-w-prose py-8">
            <h2 className="text-base font-medium">{t('emptyTitle')}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{t('intro')} {t('emptyBody')}</p>
          </div>
        )
        : (
          <>
            <FilterTabs
              label={t('filterLabel')}
              tabs={[
                { key: 'all', label: ts('all'), count: matching.length, href: href(), current: !status },
                ...STATUSES.map((s) => ({
                  key: s, label: ts(s), count: matching.filter((x) => x.status === s).length, href: href(s), current: status === s,
                })),
              ]}
            />
            <UrlSearch label={t('search')} />
            {shown.length > 0
              ? <ThreadList threads={shown} />
              : (
                <p className="py-6 text-sm text-muted-foreground">
                  {query ? t('noMatch', { query }) : t('noneInStatus')}{' '}
                  <Link href="/research/threads" className={textLink}>{t('showAll')}</Link>
                </p>
              )}
          </>
        )}
    </div>
  );
}

export default function ThreadsPage(props: PageProps) {
  return (
    <PagePadding>
      <Suspense fallback={<ThreadListSkeleton />}><Threads {...props} /></Suspense>
    </PagePadding>
  );
}
