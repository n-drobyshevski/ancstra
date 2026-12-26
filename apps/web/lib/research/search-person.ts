import { sql } from 'drizzle-orm';
import type { SuggestedSearch } from '@ancstra/ai';
import { isPresumablyLiving } from '@ancstra/auth';
import type { FamilyDatabase } from '@ancstra/db';
import type { SearchOutcome } from '@ancstra/db/vocab';
import type { LinkContext } from '@ancstra/research/links';
import { getLivingThreshold } from '@/lib/auth/living-threshold';
import { getCentralDb } from '@/lib/db-singleton';
import { queryKey } from './page-key';
import { listSearchAttempts, type SearchAttemptRow } from './search-attempts';
import { searchIdeas, type SearchIdea } from './search-ideas';
import { FORUM_HOST } from './source-log';

export interface LoggedSearch {
  id: string;
  query: string;
  /** `in` parameter that repeats it. */
  sources?: string;
  label: string | null;
  outcome: SearchOutcome;
  /** Milliseconds. */
  at: number;
}

export interface SearchPerson {
  id: string;
  name: string;
  birthYear: number | null;
  deathYear: number | null;
  /** May be alive: their name is not put into searches. */
  living: boolean;
  surnames: string[];
  ideas: Array<SearchIdea & { last: LoggedSearch | null }>;
  /** Other searches from the log, newest first. */
  earlier: LoggedSearch[];
  /** What outside databases are opened with. */
  links: LinkContext;
}

const LOG_ROWS = 200;
const key = (s: { query: string; sources?: string }) => `${s.sources ?? ''}|${queryKey(s.query)}`;

export function loggedSearch(row: SearchAttemptRow): LoggedSearch | null {
  if (!row.query?.trim()) return null;
  return {
    id: row.id,
    query: row.query,
    sources: row.providerLabel === FORUM_HOST ? 'domain_search' : undefined,
    label: row.providerLabel,
    outcome: row.outcome as SearchOutcome,
    at: row.searchedAt.getTime(),
  };
}

/** One person as the search page needs them; null when they are not in the tree. */
export async function getSearchPerson(db: FamilyDatabase, id: string, livingThreshold: number): Promise<SearchPerson | null> {
  const [person] = await db.all<{ sex: 'M' | 'F' | 'U'; living: number; livingSource: string | null; birth: number | null; death: number | null }>(sql`
    SELECT p.sex, p.is_living AS living, p.living_source AS livingSource, s.birth_date_sort AS birth, s.death_date_sort AS death
    FROM persons p LEFT JOIN person_summary s ON s.person_id = p.id
    WHERE p.id = ${id} AND p.deleted_at IS NULL
  `);
  if (!person) return null;
  const [names, places, log] = await Promise.all([
    db.all<{ given: string; surname: string }>(sql`
      SELECT given_name AS given, surname FROM person_names WHERE person_id = ${id} ORDER BY is_primary DESC, sort_order, id
    `),
    db.all<{ place: string }>(sql`
      SELECT place_text AS place FROM events WHERE person_id = ${id} AND trim(coalesce(place_text, '')) <> ''
      ORDER BY event_type <> 'birth', date_sort
    `),
    listSearchAttempts(db, { personId: id, limit: LOG_ROWS }),
  ]);

  const year = (date: number | null) => (date ? Math.floor(date / 10000) || null : null);
  const birthYear = year(person.birth);
  const deathYear = year(person.death);
  const living = isPresumablyLiving(
    { isLiving: Boolean(person.living), livingSource: person.livingSource, birthDateSort: person.birth ?? undefined, deathDateSort: person.death ?? undefined }, livingThreshold,
  );

  const logged = log.items.flatMap((r) => loggedSearch(r) ?? []);
  const latest = new Map<string, LoggedSearch>();
  for (const s of logged) if (!latest.has(key(s))) latest.set(key(s), s);
  const ideas = living ? [] : searchIdeas({ names, sex: person.sex, birthYear, places: places.map((p) => p.place) });
  const suggested = new Set(ideas.map(key));
  const main = names[0];

  return {
    id,
    name: [main?.given, main?.surname].map((s) => s?.trim()).filter(Boolean).join(' '),
    birthYear,
    deathYear,
    living,
    surnames: [...new Set(names.map((n) => n.surname.trim()).filter(Boolean))],
    ideas: ideas.map((i) => ({ ...i, last: latest.get(key(i)) ?? null })),
    earlier: [...latest].filter(([k]) => !suggested.has(k)).map(([, s]) => s),
    links: living ? {} : {
      given: main?.given || undefined, surname: main?.surname || undefined,
      birthYear: birthYear ?? undefined, deathYear: deathYear ?? undefined, place: places[0]?.place,
    },
  };
}

/** The same searches for the assistant; null when the person is not in the tree. */
export async function suggestSearches(db: FamilyDatabase, personId: string, familyId: string): Promise<SuggestedSearch[] | null> {
  const person = await getSearchPerson(db, personId, await getLivingThreshold(await getCentralDb(), familyId));
  return person && person.ideas.map(({ query, sources, last }) => ({
    query,
    ...(sources && { providers: [sources] }),
    ...(last && { lastSearched: { on: new Date(last.at).toISOString().slice(0, 10), outcome: last.outcome } }),
  }));
}
