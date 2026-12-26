import { useFormatter, useTranslations } from 'next-intl';
import { textLink } from '@/components/research/shared/person-link';
import { Link } from '@/i18n/navigation';
import type { LoggedSearch, SearchPerson } from '@/lib/research/search-person';
import { searchUrl } from './search-url';

const SHOWN = 8;
const list = 'divide-y divide-border rounded-lg border border-border bg-card';
const row = 'relative flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-4 py-3 first:rounded-t-lg last:rounded-b-lg hover:bg-muted/40 has-focus-visible:ring-2 has-focus-visible:ring-inset has-focus-visible:ring-ring';

function useLastResult() {
  const t = useTranslations('research');
  const format = useFormatter();
  return (s: LoggedSearch) => t('search.lastTime', {
    outcome: t(`searchOutcome.${s.outcome}`),
    date: format.dateTime(new Date(s.at), { dateStyle: 'medium', timeZone: 'UTC' }),
  });
}

/** A search that runs when its row is clicked. */
export function SearchRow({ search, person, note }: { search: { query: string; sources?: string; label?: string | null }; person: string; note: string | null }) {
  const t = useTranslations('research.search');
  const where = search.sources === 'domain_search' ? t('source.domain_search') : search.label;
  return (
    <li className={row}>
      <span className="min-w-0 text-sm wrap-anywhere">
        <Link href={searchUrl({ query: search.query, person, sources: search.sources })} className="font-medium outline-none after:absolute after:inset-0">
          {search.query}
        </Link>
        {where && <span className="text-muted-foreground"> · {where}</span>}
      </span>
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
    </li>
  );
}

/** What to search for one person, with what is already known about each search. */
export function PersonSearches({ person }: { person: SearchPerson }) {
  const t = useTranslations('research.search');
  const last = useLastResult();
  const name = person.name;

  return (
    <div className="space-y-6">
      {person.living
        ? <p className="max-w-prose text-sm">{t('living', { name })}</p>
        : person.ideas.length === 0 && <p className="max-w-prose text-sm">{t('noSurname', { name })}</p>}
      {person.ideas.length > 0 && (
        <section aria-labelledby="ideas" className="space-y-2">
          <h2 id="ideas" className="text-lg font-medium">{t('ideas')}</h2>
          <ul className={list}>
            {person.ideas.map((idea) => (
              <SearchRow key={`${idea.sources}|${idea.query}`} search={idea} person={person.id} note={idea.last && last(idea.last)} />
            ))}
          </ul>
        </section>
      )}
      {person.earlier.length > 0 && (
        <section aria-labelledby="earlier" className="space-y-2">
          <h2 id="earlier" className="text-lg font-medium">{t('earlier')}</h2>
          <ul className={list}>
            {person.earlier.slice(0, SHOWN).map((s) => <SearchRow key={s.id} search={s} person={person.id} note={last(s)} />)}
          </ul>
          <Link href={`/persons/${person.id}?view=research-log`} className={`${textLink} inline-block py-1 text-sm`}>{t('wholeLog')}</Link>
        </section>
      )}
    </div>
  );
}

/** The family's latest searches and records, for picking up where the work stopped. */
export function RecentSearches({ searches }: { searches: Array<LoggedSearch & { personId: string; personName: string }> }) {
  const t = useTranslations('research.search');
  const last = useLastResult();
  return (
    <ul className={list}>
      {searches.map((s) => (
        <SearchRow key={s.id} search={s} person={s.personId} note={t('forPerson', { name: s.personName, last: last(s) })} />
      ))}
    </ul>
  );
}
