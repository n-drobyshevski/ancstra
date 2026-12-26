'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { SearchResult } from '@ancstra/research';
import { findSurnames, quotedWords } from '@ancstra/research/links';
import { textLink } from '@/components/research/shared/person-link';
import { send, useAction } from '@/components/research/shared/use-action';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Link } from '@/i18n/navigation';
import { useActiveThread } from '@/lib/research/active-thread';
import { hostOf } from '@/lib/research/link-display';
import { rankResults } from '@/lib/research/rank-results';
import { useRecordSearch } from '@/lib/research/search-client';
import { logEntryFor } from '@/lib/research/source-log';
import { MarkedText } from './marked-text';

type SourceKey = 'web_search';

interface SearchResultsProps {
  query: string;
  /** Ids joined with commas, as in the address. */
  sources: string;
  person: { id: string; name: string; surnames: string[] } | null;
}

/** Pages found for one query, those that name the surname first. */
export function SearchResults({ query, sources, person }: SearchResultsProps) {
  const t = useTranslations('research.search');
  const search = useRecordSearch(query, sources);
  const { results, complete, failed, saved, markSaved, retry } = search;
  const sourceName = (id: string) => t(`source.${id as SourceKey}`);

  const surnames = [...new Set([...search.sources.flatMap((s) => quotedWords(s.query)), ...(person?.surnames ?? [])])];
  const names = (r: SearchResult) => surnames.length === 0 || findSurnames(`${r.title} ${r.snippet}`, surnames).length > 0;
  const ranked = rankResults(results, query, surnames);
  const hits = ranked.filter(names);
  const others = ranked.filter((r) => !names(r));
  const silent = search.sources.filter((s) => s.status === 'error' || s.status === 'timeout');
  const waiting = search.sources.filter((s) => s.status === 'pending');
  const reworded = search.sources.filter((s) => s.query !== query);

  const list = (rows: SearchResult[]) => (
    <ul className="divide-y divide-border rounded-lg border border-border bg-card">
      {rows.map((r) => (
        <ResultRow
          key={r.url}
          result={r}
          surnames={surnames}
          source={search.sources.length > 1 ? sourceName(r.providerId) : null}
          savedId={saved[r.url]}
          onSaved={(id) => markSaved(r.url, id)}
          context={{ personId: person?.id, search: { query, sources: sources.split(',') } }}
        />
      ))}
    </ul>
  );

  return (
    <section aria-labelledby="results" className="space-y-3">
      <h2 id="results" className="sr-only">{t('results')}</h2>
      <p role="status" className="text-sm text-muted-foreground">
        {complete
          ? !failed && silent.length < search.sources.length && t('found', { count: results.length })
          : waiting.length > 0 ? t('searching', { sources: waiting.map((s) => sourceName(s.id)).join(', ') }) : t('starting')}
      </p>
      {reworded.map((s) => (
        <p key={s.id} className="text-sm text-muted-foreground">{t('sentAs', { source: sourceName(s.id), query: s.query })}</p>
      ))}

      {!complete && results.length === 0 && <ResultsSkeleton />}
      {hits.length > 0 && list(hits)}
      {hits.length === 0 && others.length > 0 && complete && (
        <p className="text-sm">{t('noneNamed', { surname: surnames.join(', ') })}</p>
      )}
      {others.length > 0 && (
        <details className="group">
          <summary className="flex min-h-11 w-fit cursor-pointer items-center rounded-sm text-sm underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring md:min-h-8">
            {t('others', { count: others.length, surname: surnames.join(', ') })}
          </summary>
          <div className="mt-2">{list(others)}</div>
        </details>
      )}

      {complete && (failed || silent.length > 0) && (
        <div role="alert" className="rounded-lg border border-border px-4 py-3 text-sm">
          <p>
            {failed || silent.length === search.sources.length
              ? t('unavailable')
              : t('partly', { sources: silent.map((s) => sourceName(s.id)).join(', ') })}
          </p>
          <Button variant="outline" className="mt-2" onClick={retry}>{t('retry')}</Button>
        </div>
      )}
      {complete && !failed && silent.length === 0 && results.length === 0 && (
        <div className="max-w-prose py-2 text-sm">
          <p>{t('empty')}</p>
          <p className="mt-1 text-muted-foreground">{t('emptyAdvice')}</p>
        </div>
      )}
      {complete && !failed && silent.length === 0 && person && (
        <NothingUseful personId={person.id} query={query} sources={sources} count={results.length} />
      )}
    </section>
  );
}

function ResultRow({ result, surnames, source, savedId, onSaved, context }: {
  result: SearchResult;
  surnames: string[];
  source: string | null;
  savedId: string | undefined;
  onSaved: (id: string) => void;
  context: { personId?: string; search: { query: string; sources: string[] } };
}) {
  const t = useTranslations('research.search');
  const { pending, run } = useAction();
  const [justSaved, setJustSaved] = useState(false);
  const title = result.title.trim() || result.url;

  return (
    <li className="flex items-start justify-between gap-3 px-4 py-3">
      <div className="min-w-0 space-y-0.5">
        <h3 className="text-base font-medium text-pretty wrap-anywhere">
          <a href={result.url} target="_blank" rel="noreferrer" className={textLink}>{title}</a>
        </h3>
        <p className="truncate text-xs text-muted-foreground">{[source, hostOf(result.url)].filter(Boolean).join(' · ')}</p>
        {result.snippet && (
          <p className="line-clamp-3 max-w-prose text-sm wrap-anywhere text-foreground/80">
            <MarkedText text={result.snippet} surnames={surnames} />
          </p>
        )}
      </div>
      {savedId
        ? (
          <Link
            href={`/research/records/${savedId}`}
            aria-label={t('openSaved', { title })}
            // The button that had focus is gone; its place in the page stays with the reader.
            ref={(el) => { if (justSaved) el?.focus(); }}
            className={`${textLink} shrink-0 py-1.5 text-sm`}
          >
            {t('saved')}
          </Link>
        )
        : (
          <Button
            variant="outline"
            className="shrink-0"
            disabled={pending}
            aria-label={t('saveOne', { title })}
            onClick={() => run(async () => {
              const { id } = await send<{ id: string }>('/api/research/items', {
                title: title.slice(0, 500), url: result.url, snippet: result.snippet.slice(0, 2000) || undefined, ...context,
              });
              setJustSaved(true);
              onSaved(id);
            }, { refresh: false })}
          >
            {t(pending ? 'saving' : 'save')}
          </Button>
        )}
    </li>
  );
}

/** One line in the person's log, so that nobody repeats an empty search. */
function NothingUseful({ personId, query, sources, count }: { personId: string; query: string; sources: string; count: number }) {
  const t = useTranslations('research.search.nothing');
  const { thread } = useActiveThread();
  const { pending, run } = useAction();
  const [logged, setLogged] = useState(false);

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border pt-3 text-sm" aria-live="polite">
      {logged
        ? <p>{t.rich('done', { log: (label) => <Link href={`/persons/${personId}?view=research-log`} className={textLink}>{label}</Link> })}</p>
        : (
          <>
            <p className="text-muted-foreground">{t('ask')}</p>
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => run(() => send(`/api/persons/${personId}/search-attempts`, {
                ...logEntryFor(sources.split(',')),
                threadId: thread?.id ?? null, query, searchedAt: new Date().toISOString(), outcome: 'negative',
                notes: t('note', { count }),
              }), { onDone: () => setLogged(true), refresh: false })}
            >
              {t('log')}
            </Button>
          </>
        )}
    </div>
  );
}

export function ResultsSkeleton() {
  return (
    <div className="divide-y divide-border rounded-lg border border-border" aria-hidden>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="space-y-2 px-4 py-3.5"><Skeleton className="h-5 w-2/3" /><Skeleton className="h-3 w-24" /><Skeleton className="h-4 w-full" /></div>
      ))}
    </div>
  );
}
