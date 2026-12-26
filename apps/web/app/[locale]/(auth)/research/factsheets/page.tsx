import { Suspense, type ReactNode } from 'react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import type { Database } from '@ancstra/db';
import { countRelationshipProposals, getFactsheetView, listAllFactsheetLinks, listFactsheetEntries } from '@ancstra/research';
import { PagePadding } from '@/components/page-padding';
import { FactsheetGraph } from '@/components/research/factsheets/factsheet-graph';
import { FactsheetList } from '@/components/research/factsheets/factsheet-list';
import { FactsheetSkeleton, FactsheetsSkeleton } from '@/components/research/factsheets/factsheet-skeletons';
import { FactsheetView } from '@/components/research/factsheets/factsheet-view';
import { NewFactsheetButton } from '@/components/research/factsheets/new-factsheet-button';
import { textLink } from '@/components/research/shared/person-link';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { requirePagePermission } from '@/lib/auth/page-guard';
import { getFamilyDb } from '@/lib/db';
import { cn } from '@/lib/utils';

interface PageProps {
  params: Promise<{ locale: Locale }>;
  searchParams: Promise<{ fs?: string; view?: string }>;
}

async function Factsheets({ params, searchParams }: PageProps) {
  const [{ locale }, { fs, view }] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const ctx = await requirePagePermission('ai:research');
  const db = await getFamilyDb(ctx.dbFilename);
  const [entries, proposals, t] = await Promise.all([
    listFactsheetEntries(db), countRelationshipProposals(db), getTranslations('factsheet'),
  ]);
  const open = entries.filter((e) => e.status === 'draft' || e.status === 'ready');

  if (view === 'graph') return <Graph db={db} sheets={open} locale={locale} />;

  if (entries.length === 0 && !fs) {
    return (
      <div className="mx-auto w-full max-w-6xl space-y-4">
        <Header heading="h1" title={t('title')} />
        <p className="max-w-prose text-sm text-muted-foreground">{t('intro')}</p>
        <Proposals count={proposals} locale={locale} />
      </div>
    );
  }

  const shownId = fs ?? open[0]?.id ?? null;
  return (
    <div className="mx-auto grid w-full max-w-6xl gap-x-10 md:grid-cols-[18rem_minmax(0,1fr)]">
      <div
        className={cn(
          'space-y-3 md:sticky md:top-[calc(var(--app-chrome-h)+1.25rem)] md:max-h-[calc(100dvh-var(--app-chrome-h)-3rem)] md:self-start md:overflow-y-auto',
          // Room for focus rings, which the scrolling box would cut off.
          'md:-m-1 md:p-1',
          fs && 'max-md:hidden',
        )}
      >
        {/* The factsheet's own title is the page heading once one is open. */}
        <Header heading={shownId ? 'h2' : 'h1'} title={t('title')} />
        <FactsheetList entries={entries} shownId={shownId} chosen={Boolean(fs)} />
        {open.length > 1 && (
          <p className="text-sm"><Link href="/research/factsheets?view=graph" className={textLink}>{t('list.graph')}</Link></p>
        )}
        <Proposals count={proposals} locale={locale} />
      </div>
      <div className={cn('min-w-0', !fs && 'max-md:hidden')}>
        {shownId
          ? <Suspense key={shownId} fallback={<FactsheetSkeleton />}><Sheet db={db} id={shownId} options={open} locale={locale} /></Suspense>
          : <p className="text-sm text-muted-foreground">{t('list.pick')}</p>}
      </div>
    </div>
  );
}

async function Sheet({ db, id, options, locale }: { db: Database; id: string; options: Array<{ id: string; title: string }>; locale: Locale }) {
  setRequestLocale(locale);
  const sheet = await getFactsheetView(db, id);
  if (sheet) return <FactsheetView sheet={sheet} options={options.map(({ id: value, title }) => ({ id: value, title }))} />;
  const t = await getTranslations('factsheet');
  return (
    <div className="py-8">
      <h1 className="text-xl font-semibold">{t('notFound.title')}</h1>
      <p className="mt-1 mb-4 text-sm text-muted-foreground">{t('notFound.body')}</p>
      <Link href="/research/factsheets" className={`${textLink} py-1 text-sm`}>{t('title')}</Link>
    </div>
  );
}

async function Graph({ db, sheets, locale }: { db: Database; sheets: Awaited<ReturnType<typeof listFactsheetEntries>>; locale: Locale }) {
  const [t, all] = await Promise.all([getTranslations({ locale, namespace: 'factsheet' }), listAllFactsheetLinks(db)]);
  const shown = new Set(sheets.map((s) => s.id));
  const links = all
    .filter((l) => shown.has(l.fromFactsheetId) && shown.has(l.toFactsheetId))
    .map((l) => ({ id: l.id, from: l.fromFactsheetId, to: l.toFactsheetId, relation: l.relationshipType }));
  return (
    <div className="mx-auto w-full max-w-6xl space-y-3">
      <Link href="/research/factsheets" className={`${textLink} py-1 text-sm text-muted-foreground`}>{t('title')}</Link>
      <h1 className="text-xl font-semibold">{t('graph.title')}</h1>
      <p className="text-sm text-muted-foreground">
        {t(sheets.length > 0 ? 'graph.hint' : 'graph.none')}
        {/* Lines are drawn with a mouse; on a phone links are added on the factsheet. */}
        {sheets.length > 1 && <span className="max-md:hidden"> {t('graph.hintLink')}</span>}
      </p>
      {sheets.length > 0 && <FactsheetGraph sheets={sheets} links={links} />}
    </div>
  );
}

function Header({ heading: Heading, title }: { heading: 'h1' | 'h2'; title: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <Heading className="text-xl font-semibold">{title}</Heading>
      <NewFactsheetButton />
    </div>
  );
}

async function Proposals({ count, locale }: { count: number; locale: Locale }) {
  if (count === 0) return null;
  const t = await getTranslations({ locale, namespace: 'factsheet.list' });
  return <p className="text-sm"><Link href="/inbox?type=ai_proposal" className={textLink}>{t('proposals', { count })}</Link></p>;
}

export default function FactsheetsPage(props: PageProps) {
  return (
    <PagePadding>
      <Suspense fallback={<FactsheetsSkeleton />}><Factsheets {...props} /></Suspense>
    </PagePadding>
  );
}
