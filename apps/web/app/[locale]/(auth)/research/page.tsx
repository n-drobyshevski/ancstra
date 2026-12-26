import { Suspense } from 'react';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { getThread, listRecordEntries, namePersons } from '@ancstra/research';
import type { FamilyDatabase } from '@ancstra/db';
import { PagePadding } from '@/components/page-padding';
import { AddRecordButton } from '@/components/research/records/add-record-button';
import { RecordList } from '@/components/research/records/record-list';
import { ResearchChat } from '@/components/research/research-chat';
import { ResearchLinksPanel } from '@/components/research/research-links-panel';
import { PersonSearches, RecentSearches } from '@/components/research/search/person-searches';
import { SearchForm } from '@/components/research/search/search-form';
import { ResultsSkeleton, SearchResults } from '@/components/research/search/search-results';
import { searchUrl } from '@/components/research/search/search-url';
import { textLink } from '@/components/research/shared/person-link';
import { Skeleton } from '@/components/ui/skeleton';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { getLivingThreshold } from '@/lib/auth/living-threshold';
import { requirePagePermission } from '@/lib/auth/page-guard';
import { getFamilyDb } from '@/lib/db';
import { getCentralDb } from '@/lib/db-singleton';
import { getActiveThreadIdFromCookies } from '@/lib/research/active-thread-server';
import { listSearchAttempts } from '@/lib/research/search-attempts';
import { getSearchPerson, loggedSearch } from '@/lib/research/search-person';
import { chooseSources, searchSources } from '@/lib/research/search-sources';

const RECENT_SEARCHES = 5;
const RECENT_RECORDS = 3;

interface PageProps {
  params: Promise<{ locale: Locale }>;
  searchParams: Promise<{ q?: string; person?: string; in?: string }>;
}

async function Search({ params, searchParams }: PageProps) {
  const [{ locale }, { q = '', person: personId, in: wanted }] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const ctx = await requirePagePermission('ai:research');
  const [db, centralDb, t] = await Promise.all([getFamilyDb(ctx.dbFilename), getCentralDb(), getTranslations('research.search')]);
  const person = personId ? await getSearchPerson(db, personId, await getLivingThreshold(centralDb, ctx.familyId)) : null;

  const query = q.trim().slice(0, 300);
  const available = searchSources();
  const chosen = chooseSources(available, wanted).map((s) => s.id);
  const sources = chosen.join(',');

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <div className="flex flex-wrap gap-2">
          <ResearchChat personId={person?.id} query={query || undefined} />
          <AddRecordButton key={person?.id} person={person} />
        </div>
      </div>
      <SearchForm
        key={`${person?.id}|${sources}|${query}`}
        query={query} person={person} sources={available.map((s) => s.id)} chosen={chosen}
      />
      {personId && !person && <p role="alert" className="text-sm">{t('personGone')}</p>}

      {query && (
        <>
          <SearchResults key={`${person?.id}|${sources}|${query}`} query={query} sources={sources} person={person} />
          {person && (
            <Link href={searchUrl({ person: person.id })} className={`${textLink} inline-block py-1 text-sm`}>
              {t('moreFor', { name: person.name })}
            </Link>
          )}
        </>
      )}
      {!query && person && <PersonSearches person={person} />}
      {!query && !person && <Recent db={db} familyId={ctx.familyId} locale={locale} />}
      {!query && <ResearchLinksPanel context={person ? person.links : undefined} isLiving={person?.living} />}
    </div>
  );
}

async function Recent({ db, familyId, locale }: { db: FamilyDatabase; familyId: string; locale: Locale }) {
  setRequestLocale(locale);
  const threadId = await getActiveThreadIdFromCookies(familyId);
  const [t, log, records, thread] = await Promise.all([
    getTranslations('research.search'),
    listSearchAttempts(db, { limit: 40 }),
    listRecordEntries(db, { limit: RECENT_RECORDS }),
    threadId ? getThread(db, threadId) : null,
  ]);
  const people = await namePersons(db, [...new Set([...log.items.map((r) => r.personId), ...(thread?.seedPersonId ? [thread.seedPersonId] : [])])]);
  const seen = new Set<string>();
  const searches = log.items.flatMap((r) => {
    const s = loggedSearch(r);
    const person = people.get(r.personId);
    const key = `${r.personId}|${s?.sources}|${s?.query}`;
    if (!s || !person?.name || seen.has(key)) return [];
    seen.add(key);
    return [{ ...s, personId: r.personId, personName: person.name }];
  }).slice(0, RECENT_SEARCHES);
  const subject = thread?.seedPersonId ? people.get(thread.seedPersonId) : undefined;

  return (
    <>
      {subject?.name && (
        <p className="text-sm">
          {t.rich('forThread', {
            thread: thread!.title,
            name: subject.name,
            person: (label) => <Link href={searchUrl({ person: subject.id })} className={textLink}>{label}</Link>,
          })}
        </p>
      )}
      {searches.length > 0 && (
        <section aria-labelledby="recent-searches" className="space-y-2">
          <h2 id="recent-searches" className="text-lg font-medium">{t('recent')}</h2>
          <RecentSearches searches={searches} />
        </section>
      )}
      {records.entries.length > 0 && (
        <section aria-labelledby="recent-records" className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="recent-records" className="text-lg font-medium">{t('recentRecords')}</h2>
            <Link href="/research/records" className={`${textLink} py-1 text-sm`}>{t('allRecords')}</Link>
          </div>
          <RecordList records={records.entries} />
        </section>
      )}
    </>
  );
}

export default function ResearchPage(props: PageProps) {
  return (
    <PagePadding>
      <Suspense
        fallback={(
          <div className="mx-auto w-full max-w-3xl space-y-6" aria-busy="true">
            <Skeleton className="h-7 w-40" />
            <Skeleton className="h-10 w-full" />
            <ResultsSkeleton />
          </div>
        )}
      >
        <Search {...props} />
      </Suspense>
    </PagePadding>
  );
}
