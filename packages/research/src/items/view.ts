import { sql } from 'drizzle-orm';
import type { Confidence, Database, FactsheetStatus, SourceKind } from '@ancstra/db';
import { RELATIVE_FACT_TYPES } from '@ancstra/db/vocab';
import { namePersons, type NamedPerson } from '../threads/overview';
import { ITEM_PEOPLE, listResearchItems, peopleOfItems, type ResearchItemFilters } from './queries';

/** Read models for the pages about saved records: names instead of ids, and counts. */

export interface RecordEntry {
  id: string;
  title: string;
  url: string | null;
  /** Beginning of the saved text. */
  excerpt: string | null;
  createdAt: string;
  /** Facts read from it that nobody has set aside. */
  factCount: number;
  people: NamedPerson[];
}

const EXCERPT_CHARS = 280;
const toUrl = (url: string | null) => (url && /^https?:\/\//i.test(url) ? url : null);
const collapse = (text: string | null) => text?.replace(/\s+/g, ' ').trim() || null;

/** Saved records, newest first. `more` says whether there are others after this page. */
export async function listRecordEntries(
  db: Database,
  filters: ResearchItemFilters & { limit: number },
): Promise<{ entries: RecordEntry[]; more: boolean }> {
  const found = await listResearchItems(db, { ...filters, limit: filters.limit + 1 });
  const items = found.slice(0, filters.limit);
  const [counts, people] = await Promise.all([
    db.all<{ id: string; n: number }>(sql`
      SELECT research_item_id AS id, COUNT(*) AS n FROM research_facts
      WHERE research_item_id IN (SELECT value FROM json_each(${JSON.stringify(items.map((i) => i.id))}))
        AND (accepted IS NULL OR accepted = 1)
      GROUP BY research_item_id
    `),
    namePersons(db, [...new Set(items.flatMap((i) => i.personIds))]),
  ]);
  const countOf = new Map(counts.map((c) => [c.id, Number(c.n)]));
  return {
    more: found.length > items.length,
    entries: items.map((i) => ({
      id: i.id,
      title: i.title,
      url: toUrl(i.url),
      excerpt: collapse(i.snippet ?? i.fullText)?.slice(0, EXCERPT_CHARS) ?? null,
      createdAt: i.createdAt,
      factCount: countOf.get(i.id) ?? 0,
      people: i.personIds.flatMap((p) => people.get(p) ?? []),
    })),
  };
}

/** A record together with what it says about one person. */
export interface PersonSource extends Omit<RecordEntry, 'people' | 'factCount'> {
  facts: Array<{ id: string; type: string; value: string; accepted: boolean | null }>;
}

const PERSON_RECORDS = 200;

/** The records about one person, those that give facts about them first. */
export async function listPersonRecords(db: Database, personId: string): Promise<PersonSource[]> {
  const [items, facts] = await Promise.all([
    listResearchItems(db, { personId, limit: PERSON_RECORDS }),
    db.all<{ id: string; itemId: string; type: string; value: string; accepted: number | null }>(sql`
      SELECT f.id, f.research_item_id AS itemId, f.fact_type AS type, f.fact_value AS value, f.accepted
      FROM research_facts f LEFT JOIN factsheets s ON s.id = f.factsheet_id
      WHERE f.research_item_id IS NOT NULL AND COALESCE(f.person_id, s.promoted_person_id) = ${personId}
      ORDER BY f.created_at, f.id
    `),
  ]);
  const factsOf = new Map<string, typeof facts>();
  for (const f of facts) factsOf.set(f.itemId, [...(factsOf.get(f.itemId) ?? []), f]);
  return items
    .map((i) => ({
      id: i.id,
      title: i.title,
      url: toUrl(i.url),
      excerpt: collapse(i.snippet ?? i.fullText)?.slice(0, EXCERPT_CHARS) ?? null,
      createdAt: i.createdAt,
      facts: (factsOf.get(i.id) ?? []).map(({ id, type, value, accepted }) => ({ id, type, value, accepted: accepted === null ? null : accepted === 1 })),
    }))
    .sort((a, b) => Number(b.facts.length > 0) - Number(a.facts.length > 0));
}

/** How many records each filter of the list holds. */
export async function countRecords(db: Database): Promise<{ all: number; noFacts: number; noPeople: number }> {
  const [row] = await db.all<{ total: number; noFacts: number | null; noPeople: number | null }>(sql`
    SELECT COUNT(*) AS total,
      SUM(id NOT IN (SELECT research_item_id FROM research_facts WHERE research_item_id IS NOT NULL)) AS noFacts,
      SUM(id NOT IN (SELECT item_id FROM (${ITEM_PEOPLE}))) AS noPeople
    FROM research_items
  `);
  return { all: Number(row?.total ?? 0), noFacts: Number(row?.noFacts ?? 0), noPeople: Number(row?.noPeople ?? 0) };
}

export interface RecordFactView {
  id: string;
  type: string;
  value: string;
  quote: string | null;
  confidence: Confidence;
  /** true = chosen in a conflict, false = set aside, null = nobody decided. */
  accepted: boolean | null;
  /** Set when the value is another person of the tree, as in a relationship proposal. */
  relative: NamedPerson | null;
}

/** Facts of one record about one subject. */
export interface RecordFactGroup {
  key: string;
  factsheet: { id: string; title: string; status: FactsheetStatus } | null;
  person: NamedPerson | null;
  facts: RecordFactView[];
}

export interface RecordView {
  id: string;
  title: string;
  url: string | null;
  /** The saved words of the source; null when only a search engine's extract is there. */
  text: string | null;
  snippet: string | null;
  locator: string | null;
  sourceKind: SourceKind | null;
  notes: string | null;
  discoveryMethod: string;
  searchQuery: string | null;
  createdAt: string;
  /** `linked`: tied to the record by hand, so it can be untied. */
  people: Array<NamedPerson & { linked: boolean }>;
  groups: RecordFactGroup[];
  threads: Array<{ id: string; title: string }>;
  derivedFrom: { id: string; title: string } | null;
  /** Other records saved from the same page. */
  samePage: Array<{ id: string; title: string }>;
  /** Facts and records that rest on this one; it can be deleted only when there are none. */
  usedBy: number;
}

export async function getRecordView(db: Database, id: string): Promise<RecordView | null> {
  const [item] = await db.all<{
    id: string; title: string; url: string | null; text: string | null; snippet: string | null; locator: string | null;
    sourceKind: SourceKind | null; notes: string | null; discoveryMethod: string; searchQuery: string | null; createdAt: string;
    fromId: string | null; fromTitle: string | null; derived: number;
  }>(sql`
    SELECT i.id, i.title, i.url, i.full_text AS text, i.snippet, i.locator, i.source_kind AS sourceKind, i.notes,
           i.discovery_method AS discoveryMethod, i.search_query AS searchQuery, i.created_at AS createdAt,
           o.id AS fromId, o.title AS fromTitle,
           (SELECT COUNT(*) FROM research_items d WHERE d.derived_from_item_id = i.id) AS derived
    FROM research_items i LEFT JOIN research_items o ON o.id = i.derived_from_item_id
    WHERE i.id = ${id}
  `);
  if (!item) return null;

  const [facts, about, linked, threads, samePage] = await Promise.all([
    db.all<{
      id: string; type: string; value: string; quote: string | null; confidence: Confidence; accepted: number | null; personId: string | null;
      sheetId: string | null; sheetTitle: string | null; sheetStatus: FactsheetStatus | null; sheetPersonId: string | null;
    }>(sql`
      SELECT f.id, f.fact_type AS type, f.fact_value AS value, f.quote, f.confidence, f.accepted, f.person_id AS personId,
             s.id AS sheetId, s.title AS sheetTitle, s.status AS sheetStatus, s.promoted_person_id AS sheetPersonId
      FROM research_facts f LEFT JOIN factsheets s ON s.id = f.factsheet_id
      WHERE f.research_item_id = ${id} ORDER BY f.created_at, f.id
    `),
    peopleOfItems(db, [id]),
    db.all<{ id: string }>(sql`SELECT person_id AS id FROM research_item_persons WHERE research_item_id = ${id}`),
    db.all<{ id: string; title: string }>(sql`
      SELECT id, title FROM research_threads
      WHERE id IN (SELECT thread_id FROM research_thread_events WHERE research_item_id = ${id})
        OR id IN (SELECT thread_id FROM search_attempts WHERE research_item_id = ${id})
        OR seed_research_item_id = ${id}
      ORDER BY updated_at DESC
    `),
    item.url
      ? db.all<{ id: string; title: string }>(sql`
          SELECT id, title FROM research_items WHERE url = ${item.url} AND id <> ${id} ORDER BY created_at LIMIT 20
        `)
      : [],
  ]);

  const isRelative = (type: string) => (RELATIVE_FACT_TYPES as readonly string[]).includes(type);
  const personIds = about.get(id) ?? [];
  const named = await namePersons(db, [...new Set([
    ...personIds,
    ...facts.flatMap((f) => [f.personId, f.sheetPersonId, isRelative(f.type) ? f.value : null]).filter((p) => p !== null),
  ])]);

  const groups = new Map<string, RecordFactGroup>();
  for (const f of facts) {
    const personId = f.personId ?? f.sheetPersonId;
    const key = f.sheetId ?? personId ?? '';
    const group = groups.get(key) ?? {
      key,
      factsheet: f.sheetId ? { id: f.sheetId, title: f.sheetTitle ?? '', status: f.sheetStatus ?? 'draft' } : null,
      person: (personId && named.get(personId)) || null,
      facts: [],
    };
    group.facts.push({
      id: f.id, type: f.type, value: f.value, quote: collapse(f.quote), confidence: f.confidence,
      accepted: f.accepted === null ? null : f.accepted === 1,
      relative: isRelative(f.type) ? named.get(f.value) ?? null : null,
    });
    groups.set(key, group);
  }
  const byHand = new Set(linked.map((l) => l.id));

  return {
    id: item.id,
    title: item.title,
    url: toUrl(item.url),
    text: item.text?.trim() || null,
    snippet: item.snippet?.trim() || null,
    locator: item.locator,
    sourceKind: item.sourceKind,
    notes: item.notes?.trim() || null,
    discoveryMethod: item.discoveryMethod,
    searchQuery: item.searchQuery,
    createdAt: item.createdAt,
    people: personIds.flatMap((p) => named.get(p) ?? []).map((p) => ({ ...p, linked: byHand.has(p.id) })),
    groups: [...groups.values()],
    threads,
    derivedFrom: item.fromId ? { id: item.fromId, title: item.fromTitle ?? '' } : null,
    samePage,
    usedBy: facts.length + Number(item.derived),
  };
}
