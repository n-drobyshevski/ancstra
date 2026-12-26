import { Suspense } from 'react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { countRecords, listRecordEntries } from '@ancstra/research';
import { PagePadding } from '@/components/page-padding';
import { AddRecordButton } from '@/components/research/records/add-record-button';
import { BrowserButton } from '@/components/research/records/browser-button';
import { RecordList } from '@/components/research/records/record-list';
import { FilterTabs } from '@/components/research/shared/filter-tabs';
import { textLink } from '@/components/research/shared/person-link';
import { UrlSearch } from '@/components/research/shared/url-search';
import { ThreadListSkeleton } from '@/components/research/threads/thread-skeletons';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { requirePagePermission } from '@/lib/auth/page-guard';
import { getFamilyDb } from '@/lib/db';

const PAGE_SIZE = 30;
const MAX_SHOWN = 600;
const FILTERS = { 'no-facts': 'facts', 'no-people': 'people' } as const;
type Filter = keyof typeof FILTERS;

interface PageProps {
  params: Promise<{ locale: Locale }>;
  searchParams: Promise<{ q?: string; show?: string; n?: string }>;
}

async function Records({ params, searchParams }: PageProps) {
  const [{ locale }, { q = '', show, n }] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const ctx = await requirePagePermission('ai:research');
  const [db, t] = await Promise.all([getFamilyDb(ctx.dbFilename), getTranslations('research.records')]);

  const query = q.trim().slice(0, 200);
  const filter = show && show in FILTERS ? (show as Filter) : undefined;
  const limit = Math.min(MAX_SHOWN, Math.max(PAGE_SIZE, Number.parseInt(n ?? '', 10) || PAGE_SIZE));
  const [counts, { entries, more }] = await Promise.all([
    countRecords(db),
    listRecordEntries(db, { q: query || undefined, missing: filter && FILTERS[filter], limit }),
  ]);

  const href = (next: { show?: Filter; n?: number }) => {
    const p = new URLSearchParams();
    if (next.show) p.set('show', next.show);
    if (query) p.set('q', query);
    if (next.n) p.set('n', String(next.n));
    return p.size > 0 ? `/research/records?${p}` : '/research/records';
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <div className="flex items-start justify-between gap-4">
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <AddRecordButton />
      </div>
      {counts.all === 0
        ? (
          <div className="max-w-prose py-8">
            <h2 className="text-base font-medium">{t('emptyTitle')}</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {t.rich('emptyBody', { search: (text) => <Link href="/research" className={textLink}>{text}</Link> })}
            </p>
          </div>
        )
        : (
          <>
            <FilterTabs
              label={t('filterLabel')}
              // The numbers are for the whole list, so they would mislead next to a search.
              tabs={[
                { key: 'all', label: t('filter.all'), count: query ? undefined : counts.all, href: href({}), current: !filter },
                { key: 'no-facts', label: t('filter.noFacts'), count: query ? undefined : counts.noFacts, href: href({ show: 'no-facts' }), current: filter === 'no-facts' },
                { key: 'no-people', label: t('filter.noPeople'), count: query ? undefined : counts.noPeople, href: href({ show: 'no-people' }), current: filter === 'no-people' },
              ]}
            />
            <UrlSearch label={t('search')} />
            {entries.length > 0
              ? <RecordList records={entries} />
              : (
                <p className="py-6 text-sm text-muted-foreground">
                  {query ? t('noMatch', { query }) : t('noneInFilter')}{' '}
                  <Link href="/research/records" className={textLink}>{t('showAll')}</Link>
                </p>
              )}
            {more && limit < MAX_SHOWN && (
              <Button variant="outline" asChild>
                <Link href={href({ show: filter, n: limit + PAGE_SIZE })} scroll={false}>{t('more')}</Link>
              </Button>
            )}
          </>
        )}
      <BrowserButton />
    </div>
  );
}

export default function RecordsPage(props: PageProps) {
  return (
    <PagePadding>
      <Suspense fallback={<ThreadListSkeleton />}><Records {...props} /></Suspense>
    </PagePadding>
  );
}
