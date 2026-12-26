import { sql } from 'drizzle-orm';
import type { CandidateRole, CandidateStatus, SearchOutcome } from '@ancstra/db/vocab';
import type { Database, FactsheetStatus } from '@ancstra/db';
import { listRelationshipProposals, PROPOSAL_FACTSHEET_IDS, type RelationshipProposal } from '../factsheets/relationship-proposals';
import { listCandidates } from './candidates';
import { getThreadTimelinePage } from './events';
import { getPersonsTouchedByThread, getThread, listThreads } from './queries';
import type { ThreadEventType, ThreadStatus, ThreadTimelineCursor, ThreadTimelinePage } from './types';

/** Read models for the thread pages: names instead of ids, and counts. */

export interface NamedPerson {
  id: string;
  name: string | null;
  birthYear: number | null;
  deathYear: number | null;
}

export interface ThreadListEntry {
  id: string;
  title: string;
  status: ThreadStatus;
  summary: string | null;
  seedPerson: NamedPerson | null;
  /** Saved sources attached in the thread. */
  sourceCount: number;
  searchCount: number;
  /** Factsheets made in the thread, without relationship proposals. */
  factsheetCount: number;
  /** Factsheets and proposals of the thread still waiting in the inbox. */
  openCount: number;
  createdAt: string;
  updatedAt: string;
}

/** Every thread, most recently active first. */
export async function listThreadsWithCounts(db: Database): Promise<ThreadListEntry[]> {
  const [threads, counts] = await Promise.all([
    listThreads(db),
    db.all<{ id: string; sources: number; searches: number; sheets: number; open: number }>(sql`
      SELECT t.id,
        (SELECT COUNT(DISTINCT e.research_item_id) FROM research_thread_events e
          WHERE e.thread_id = t.id AND e.event_type = 'item_attached') AS sources,
        (SELECT COUNT(*) FROM search_attempts s WHERE s.thread_id = t.id) AS searches,
        (SELECT COUNT(*) FROM factsheets f
          WHERE f.created_thread_id = t.id AND f.id NOT IN (${PROPOSAL_FACTSHEET_IDS})) AS sheets,
        (SELECT COUNT(*) FROM factsheets f
          WHERE f.created_thread_id = t.id AND f.status IN ('draft', 'ready')) AS open
      FROM research_threads t
    `),
  ]);
  const countsById = new Map(counts.map((c) => [c.id, c]));
  const people = await namePersons(db, threads.flatMap((t) => t.seedPersonId ?? []));
  return threads.map((t) => {
    const c = countsById.get(t.id);
    return {
      id: t.id,
      title: t.title,
      status: t.status,
      summary: t.summary,
      seedPerson: (t.seedPersonId && people.get(t.seedPersonId)) || null,
      sourceCount: Number(c?.sources ?? 0),
      searchCount: Number(c?.searches ?? 0),
      factsheetCount: Number(c?.sheets ?? 0),
      openCount: Number(c?.open ?? 0),
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    };
  });
}

export interface ThreadFactsheet {
  id: string;
  title: string;
  status: FactsheetStatus;
}

export interface ThreadCandidate {
  factsheetId: string;
  title: string;
  role: CandidateRole;
  status: CandidateStatus;
  reason: string | null;
}

export interface ThreadSearch {
  id: string;
  providerKind: string;
  providerLabel: string | null;
  query: string | null;
  outcome: SearchOutcome;
  notes: string | null;
  searchedAt: string;
}

export interface ThreadOverview {
  id: string;
  title: string;
  status: ThreadStatus;
  summary: string | null;
  createdAt: string;
  updatedAt: string;
  seedPerson: NamedPerson | null;
  people: NamedPerson[];
  factsheets: ThreadFactsheet[];
  candidates: ThreadCandidate[];
  searches: ThreadSearch[];
  /** Factsheets and proposals of the thread still waiting in the inbox. */
  openCount: number;
}

export async function getThreadOverview(db: Database, threadId: string): Promise<ThreadOverview | null> {
  const thread = await getThread(db, threadId);
  if (!thread) return null;

  const [made, candidates, searches, touched] = await Promise.all([
    db.all<ThreadFactsheet & { proposal: number }>(sql`
      SELECT f.id, f.title, f.status, f.id IN (${PROPOSAL_FACTSHEET_IDS}) AS proposal
      FROM factsheets f WHERE f.created_thread_id = ${threadId}
      ORDER BY f.updated_at DESC, f.id
    `),
    listCandidates(db, threadId),
    db.all<Omit<ThreadSearch, 'searchedAt'> & { searchedAt: number }>(sql`
      SELECT id, provider_kind AS providerKind, provider_label AS providerLabel, query, outcome, notes, searched_at AS searchedAt
      FROM search_attempts WHERE thread_id = ${threadId} ORDER BY searched_at DESC, id
    `),
    getPersonsTouchedByThread(db, threadId),
  ]);

  const titles = await titleFactsheets(db, candidates.map((c) => c.factsheetId));
  const people = await namePersons(db, [...touched, ...(thread.seedPersonId ? [thread.seedPersonId] : [])]);
  const seedPerson = (thread.seedPersonId && people.get(thread.seedPersonId)) || null;
  return {
    id: thread.id,
    title: thread.title,
    status: thread.status,
    summary: thread.summary,
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
    seedPerson,
    people: touched.flatMap((id) => (id === thread.seedPersonId ? [] : people.get(id) ?? [])),
    factsheets: made.filter((f) => !f.proposal).map(({ id, title, status }) => ({ id, title, status })),
    candidates: candidates.flatMap((c) => {
      const title = titles.get(c.factsheetId);
      return title === undefined ? [] : [{ factsheetId: c.factsheetId, title, role: c.role, status: c.status, reason: c.reason }];
    }),
    searches: searches.map((s) => ({ ...s, searchedAt: new Date(Number(s.searchedAt)).toISOString() })),
    openCount: made.filter((f) => f.status === 'draft' || f.status === 'ready').length,
  };
}

/** What an event says beyond its column value, from `payload.kind`. */
export const THREAD_EVENT_KINDS = [
  'search_logged', 'fact_corrected', 'fact_updated', 'factsheet_unlinked', 'factsheet_dismissed',
  'source_updated', 'relationship_accepted', 'relationship_declined', 'relationship_reopened', 'thread_resumed',
] as const;
export type ThreadEventKind = (typeof THREAD_EVENT_KINDS)[number];

export interface ThreadFeedEvent {
  id: string;
  type: ThreadEventType | ThreadEventKind;
  occurredAt: string;
  /** Written by the assistant (chat or connector), not typed by a person. */
  byAssistant: boolean;
  note: string | null;
  person: { id: string; name: string | null } | null;
  factsheet: { id: string; title: string } | null;
  /** Set instead of `factsheet` when the event is about a proposed relationship. */
  relation: Pick<RelationshipProposal, 'relation' | 'person1' | 'person2'> | null;
  source: { id: string; title: string; url: string | null } | null;
  search: Pick<ThreadSearch, 'providerKind' | 'providerLabel' | 'query' | 'outcome'> | null;
}

/** One page of a thread's timeline, newest first, with everything it refers to by name. */
export async function getThreadFeed(
  db: Database,
  threadId: string,
  opts: { limit?: number; cursor?: ThreadTimelineCursor } = {},
): Promise<ThreadTimelinePage<ThreadFeedEvent>> {
  const page = await getThreadTimelinePage(db, threadId, opts);
  return { events: await describeEvents(db, page.events), nextCursor: page.nextCursor };
}

type EventRow = Awaited<ReturnType<typeof getThreadTimelinePage>>['events'][number];

export async function describeEvents(db: Database, rows: EventRow[]): Promise<ThreadFeedEvent[]> {
  const parsed = rows.map((row) => ({ row, payload: parsePayload(row.payloadJson) }));
  const idsOf = (pick: (p: (typeof parsed)[number]) => unknown) =>
    [...new Set(parsed.map(pick).filter((v): v is string => typeof v === 'string'))];
  const itemIds = idsOf((p) => p.row.researchItemId);
  const searchIds = idsOf((p) => p.payload.searchAttemptId);
  const sheetIds = idsOf((p) => p.row.factsheetId);
  const [people, sheets, proposals, items, searches] = await Promise.all([
    namePersons(db, idsOf((p) => p.row.personId)),
    titleFactsheets(db, sheetIds),
    sheetIds.length ? listRelationshipProposals(db, { factsheetIds: sheetIds }) : [],
    itemIds.length
      ? db.all<{ id: string; title: string; url: string | null }>(sql`SELECT id, title, url FROM research_items WHERE id IN ${inIds(itemIds)}`)
      : [],
    searchIds.length
      ? db.all<NonNullable<ThreadFeedEvent['search']> & { id: string }>(sql`
          SELECT id, provider_kind AS providerKind, provider_label AS providerLabel, query, outcome
          FROM search_attempts WHERE id IN ${inIds(searchIds)}`)
      : [],
  ]);
  const itemById = new Map(items.map((i) => [i.id, i]));
  const proposalById = new Map(proposals.map((p) => [p.factsheetId, p]));
  const searchById = new Map(searches.map(({ id, ...s }) => [id, s]));

  return parsed.map(({ row, payload }) => {
    const kind = THREAD_EVENT_KINDS.find((k) => k === payload.kind);
    const person = row.personId ? people.get(row.personId) : undefined;
    const title = row.factsheetId ? sheets.get(row.factsheetId) : undefined;
    const proposal = row.factsheetId ? proposalById.get(row.factsheetId) : undefined;
    const proposed = proposal && row.eventType === 'factsheet_created';
    const search = typeof payload.searchAttemptId === 'string' ? searchById.get(payload.searchAttemptId) ?? null : null;
    return {
      id: row.id,
      type: kind ?? (proposed ? 'relationship_proposed' : (row.eventType as ThreadEventType)),
      occurredAt: row.occurredAt,
      byAssistant: row.actorId === 'ai' || payload.via === 'mcp',
      // The stored reason of a search or a proposal repeats it in English.
      note: search ? null : (proposed ? proposal.evidence : row.reason?.trim()) || null,
      person: person ? { id: person.id, name: person.name } : null,
      factsheet: row.factsheetId && title !== undefined && !proposal ? { id: row.factsheetId, title } : null,
      relation: proposal ? { relation: proposal.relation, person1: proposal.person1, person2: proposal.person2 } : null,
      source: (row.researchItemId && itemById.get(row.researchItemId)) || null,
      search,
    };
  });
}

function parsePayload(json: string | null): Record<string, unknown> {
  if (!json) return {};
  try {
    const value: unknown = JSON.parse(json);
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const inIds = (ids: string[]) => sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;

async function titleFactsheets(db: Database, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db.all<{ id: string; title: string }>(sql`SELECT id, title FROM factsheets WHERE id IN ${inIds(ids)}`);
  return new Map(rows.map((r) => [r.id, r.title]));
}

/** Names and years of people still in the tree. */
export async function namePersons(db: Database, ids: string[]): Promise<Map<string, NamedPerson>> {
  if (ids.length === 0) return new Map();
  const rows = await db.all<{ id: string; given: string | null; surname: string | null; birth: number | null; death: number | null }>(sql`
    SELECT p.id, n.given_name AS given, n.surname, s.birth_date_sort AS birth, s.death_date_sort AS death
    FROM persons p
    LEFT JOIN person_names n ON n.id = (SELECT id FROM person_names WHERE person_id = p.id AND is_primary = 1 LIMIT 1)
    LEFT JOIN person_summary s ON s.person_id = p.id
    WHERE p.deleted_at IS NULL AND p.id IN ${inIds(ids)}
  `);
  const year = (sort: number | null) => (sort ? Math.floor(sort / 10000) || null : null);
  return new Map(rows.map((r) => [r.id, {
    id: r.id,
    name: [r.given, r.surname].map((s) => s?.trim()).filter(Boolean).join(' ') || null,
    birthYear: year(r.birth),
    deathYear: year(r.death),
  }]));
}
