import { sql } from 'drizzle-orm';
import type { Database, Confidence } from '@ancstra/db';
import { listRelationshipProposals, PROPOSAL_FACTSHEET_IDS } from '../factsheets/relationship-proposals';
import { loadFactsheetFacts, unresolvedConflictsOf } from '../factsheets/validation';
import { analyzeFacts, isUnresolved, type RuleFact } from '../facts/conflict-rules';
import { IS_PERSON_FACT } from '../facts/person-facts';
import type {
  InboxItem, InboxItemType, InboxFilters, InboxCounts,
  FactsheetDraftItem, AIProposalItem, ConflictItem, HintItem,
} from './types';

export const INBOX_ITEM_TYPES: InboxItemType[] = ['ai_proposal', 'conflict', 'hint', 'factsheet_draft'];

const DEFAULT_LIMIT = 50;

type Scope = Pick<InboxFilters, 'threadId' | 'personId'>;

const QUERIES: { [T in InboxItemType]: (db: Database, scope: Scope) => Promise<InboxItem[]> } = {
  ai_proposal: queryProposals,
  conflict: queryConflicts,
  hint: queryHints,
  factsheet_draft: queryFactsheets,
};

/**
 * One query per kind, then merged, sorted (newest first) and cut to a page in
 * memory: a family database holds a few thousand rows at most.
 */
export async function getInbox(
  db: Database,
  filters: InboxFilters = {},
): Promise<{ items: InboxItem[]; counts: InboxCounts; hasMore: boolean }> {
  const groups = await Promise.all(INBOX_ITEM_TYPES.map((t) => QUERIES[t](db, filters)));
  const byType = Object.fromEntries(INBOX_ITEM_TYPES.map((t, i) => [t, groups[i]!.length])) as InboxCounts['byType'];
  const wanted = new Set(filters.type === undefined ? INBOX_ITEM_TYPES : [filters.type].flat());

  const all = groups
    .filter((_, i) => wanted.has(INBOX_ITEM_TYPES[i]!))
    .flat()
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  const offset = filters.offset ?? 0;
  const end = offset + (filters.limit ?? DEFAULT_LIMIT);
  return {
    items: all.slice(offset, end),
    counts: { total: Object.values(byType).reduce((sum, n) => sum + n, 0), byType },
    hasMore: end < all.length,
  };
}

export async function listInboxItems(db: Database, filters?: InboxFilters): Promise<InboxItem[]> {
  return (await getInbox(db, filters)).items;
}

export async function countInboxItems(db: Database, filters?: Scope): Promise<InboxCounts> {
  return (await getInbox(db, { ...filters, limit: 0 })).counts;
}

/** The disagreements among saved facts about one person. */
export const listPersonConflicts = (db: Database, personId: string): Promise<ConflictItem[]> => queryConflicts(db, { personId });

function inThread(rowThreadId: string | null, filter: InboxFilters['threadId']): boolean {
  if (!filter) return true;
  return filter === 'untriaged' ? rowThreadId === null : rowThreadId === filter;
}

const fullName = (given: string | null, surname: string | null) =>
  [given, surname].map((s) => s?.trim()).filter(Boolean).join(' ') || null;

async function queryProposals(db: Database, scope: Scope): Promise<AIProposalItem[]> {
  const proposals = await listRelationshipProposals(db, { statuses: ['draft', 'ready'] });
  return proposals
    .filter((p) => inThread(p.threadId, scope.threadId))
    .filter((p) => !scope.personId || p.person1.id === scope.personId || p.person2.id === scope.personId)
    .map((p) => ({
      id: `ai_proposal:${p.factsheetId}`,
      type: 'ai_proposal',
      entityId: p.factsheetId,
      threadId: p.threadId,
      threadTitle: p.threadTitle,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      proposal: p,
    }));
}

async function queryFactsheets(db: Database, scope: Scope): Promise<FactsheetDraftItem[]> {
  const rows = (await db.all<{
    id: string; title: string; status: 'draft' | 'ready'; entity_type: FactsheetDraftItem['entityType'];
    thread_id: string | null; thread_title: string | null; created_at: string; updated_at: string;
  }>(sql`
    SELECT fs.id, fs.title, fs.status, fs.entity_type,
           fs.created_thread_id AS thread_id, t.title AS thread_title, fs.created_at, fs.updated_at
    FROM factsheets fs
    LEFT JOIN research_threads t ON t.id = fs.created_thread_id
    WHERE fs.status IN ('draft', 'ready') AND fs.id NOT IN (${PROPOSAL_FACTSHEET_IDS})
      ${scope.personId
        ? sql`AND fs.id IN (SELECT factsheet_id FROM research_facts WHERE person_id = ${scope.personId} AND factsheet_id IS NOT NULL)`
        : sql``}
  `)).filter((r) => inThread(r.thread_id, scope.threadId));
  const facts = await loadFactsheetFacts(db, rows.map((r) => r.id));
  return rows.map((r) => {
    const own = facts.get(r.id) ?? [];
    return {
      id: `factsheet_draft:${r.id}`,
      type: 'factsheet_draft',
      entityId: r.id,
      title: r.title,
      threadId: r.thread_id,
      threadTitle: r.thread_title,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      factsheetStatus: r.status,
      entityType: r.entity_type,
      factCount: own.length,
      conflictCount: unresolvedConflictsOf(own).length,
    };
  });
}

interface PersonFactRow extends RuleFact {
  personId: string; given: string | null; surname: string | null;
  confidence: Confidence; quote: string | null; sourceTitle: string | null; sourceUrl: string | null;
  createdAt: string; updatedAt: string;
}

/** One item per person and point of disagreement, by the shared rules in facts/conflict-rules.ts. */
async function queryConflicts(db: Database, scope: Scope): Promise<ConflictItem[]> {
  // Facts about a person of the tree belong to no thread.
  if (scope.threadId && scope.threadId !== 'untriaged') return [];
  const rows = await db.all<Omit<PersonFactRow, 'accepted'> & { accepted: number | null }>(sql`
    SELECT f.id, f.person_id AS personId, f.fact_type AS factType, f.fact_value AS factValue,
           f.research_item_id AS researchItemId, f.accepted, f.confidence, f.quote,
           ri.title AS sourceTitle, ri.url AS sourceUrl,
           pn.given_name AS given, pn.surname, f.created_at AS createdAt, f.updated_at AS updatedAt
    FROM research_facts f
    JOIN persons p ON p.id = f.person_id AND p.deleted_at IS NULL AND p.ruled_out_at IS NULL
    LEFT JOIN person_names pn ON pn.id = (SELECT id FROM person_names WHERE person_id = p.id AND is_primary = 1 LIMIT 1)
    LEFT JOIN research_items ri ON ri.id = f.research_item_id
    WHERE ${IS_PERSON_FACT}
      ${scope.personId ? sql`AND f.person_id = ${scope.personId}` : sql``}
    ORDER BY f.id
  `);
  const byPerson = new Map<string, PersonFactRow[]>();
  for (const r of rows) {
    const list = byPerson.get(r.personId) ?? [];
    list.push({ ...r, accepted: r.accepted === null ? null : r.accepted === 1 });
    byPerson.set(r.personId, list);
  }
  return [...byPerson.values()].flatMap((facts) =>
    analyzeFacts(facts).conflicts.filter(isUnresolved).map((c): ConflictItem => {
      const open = c.facts.filter((f) => f.accepted !== false);
      return {
        id: `conflict:${facts[0]!.personId}:${c.factType}:${c.facts[0]!.id}`,
        type: 'conflict',
        entityId: c.facts[0]!.id,
        threadId: null,
        threadTitle: null,
        createdAt: open.map((f) => f.createdAt).sort()[0]!,
        updatedAt: open.map((f) => f.updatedAt).sort().at(-1)!,
        personId: facts[0]!.personId,
        personName: fullName(facts[0]!.given, facts[0]!.surname),
        factType: c.factType,
        facts: open
          .sort((a, b) => Number(b.accepted === true) - Number(a.accepted === true))
          .map((f) => ({
            id: f.id, value: f.factValue, confidence: f.confidence, accepted: f.accepted === true,
            quote: f.quote, sourceTitle: f.sourceTitle, sourceUrl: f.sourceUrl,
          })),
      };
    }),
  );
}

async function queryHints(db: Database, scope: Scope): Promise<HintItem[]> {
  // Hints are found for a person, not in a thread.
  if (scope.threadId && scope.threadId !== 'untriaged') return [];
  const rows = await db.all<{
    id: string; person_id: string; source_system: string; external_id: string; external_data: string;
    match_score: number; given: string | null; surname: string | null; created_at: string;
  }>(sql`
    SELECT mc.id, mc.person_id, mc.source_system, mc.external_id, mc.external_data, mc.match_score,
           pn.given_name AS given, pn.surname, mc.created_at
    FROM match_candidates mc
    JOIN persons p ON p.id = mc.person_id AND p.deleted_at IS NULL AND p.ruled_out_at IS NULL
    LEFT JOIN person_names pn ON pn.id = (SELECT id FROM person_names WHERE person_id = p.id AND is_primary = 1 LIMIT 1)
    WHERE mc.match_status = 'pending' ${scope.personId ? sql`AND mc.person_id = ${scope.personId}` : sql``}
  `);
  return rows.map((r) => {
    const data = parseObject(r.external_data);
    const text = (...keys: string[]) => {
      for (const k of keys) {
        const v = data[k];
        if (typeof v === 'string' && v.trim()) return v.trim();
      }
      return null;
    };
    const url = text('url');
    return {
      id: `hint:${r.id}`,
      type: 'hint',
      entityId: r.id,
      threadId: null,
      threadTitle: null,
      createdAt: r.created_at,
      updatedAt: r.created_at,
      personId: r.person_id,
      personName: fullName(r.given, r.surname),
      sourceSystem: r.source_system,
      matchScore: r.match_score,
      recordTitle: text('title', 'name', 'label') ?? r.external_id,
      recordUrl: url && /^https?:\/\//i.test(url) ? url : null,
      birthDate: text('birthDate'),
      deathDate: text('deathDate'),
      place: text('birthPlace', 'location', 'deathPlace'),
    };
  });
}

function parseObject(json: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
