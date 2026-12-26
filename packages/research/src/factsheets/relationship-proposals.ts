import { sql, type SQL } from 'drizzle-orm';
import { RELATIVE_FACT_TYPES } from '@ancstra/db';
import type { Confidence, Database, FactsheetStatus } from '@ancstra/db';
import { recordEvent } from '../threads/events';

/**
 * A relationship proposal is a `family_unit` factsheet whose only claim is
 * "person A is the parent / partner / sibling of person B", both already in
 * the tree (written by `executeProposeRelationship`). It has nobody to
 * promote: accepting it adds the relationship to the tree and closes the
 * factsheet as `merged` with no promoted person.
 */
export type ProposedRelation = 'parent_child' | 'partner' | 'sibling';

export interface ProposalPerson {
  id: string;
  name: string | null;
  birthYear: number | null;
  deathYear: number | null;
  /** False when the person has been deleted, merged away or marked as not ours since. */
  inTree: boolean;
}

export interface RelationshipProposal {
  factsheetId: string;
  status: FactsheetStatus;
  /** For parent_child, `person1` is the parent. */
  relation: ProposedRelation;
  person1: ProposalPerson;
  person2: ProposalPerson;
  evidence: string;
  confidence: Confidence;
  sourceItemId: string | null;
  sourceTitle: string | null;
  sourceUrl: string | null;
  threadId: string | null;
  threadTitle: string | null;
  createdAt: string;
  updatedAt: string;
}

const RELATION_BY_FACT: Record<(typeof RELATIVE_FACT_TYPES)[number], ProposedRelation> = {
  parent_name: 'parent_child',
  spouse_name: 'partner',
  sibling_name: 'sibling',
};

const RELATIVE_TYPES_SQL = sql.join(RELATIVE_FACT_TYPES.map((t) => sql`${t}`), sql`, `);

/** SELECT of the ids of every factsheet that is a relationship proposal. */
export const PROPOSAL_FACTSHEET_IDS: SQL = sql`
  SELECT prop_fs.id FROM factsheets prop_fs
  JOIN research_facts prop_f ON prop_f.factsheet_id = prop_fs.id
  JOIN persons prop_p1 ON prop_p1.id = prop_f.person_id
  JOIN persons prop_p2 ON prop_p2.id = prop_f.fact_value
  WHERE prop_fs.entity_type = 'family_unit'
    AND prop_f.fact_type IN (${RELATIVE_TYPES_SQL})
`;

export async function isRelationshipProposal(db: Database, factsheetId: string): Promise<boolean> {
  const rows = await db.all<{ id: string }>(sql`
    SELECT id FROM factsheets WHERE id = ${factsheetId} AND id IN (${PROPOSAL_FACTSHEET_IDS})
  `);
  return rows.length > 0;
}

/** How many proposals still wait for an answer. */
export async function countRelationshipProposals(db: Database): Promise<number> {
  const [row] = await db.all<{ n: number }>(sql`
    SELECT count(*) AS n FROM factsheets WHERE status IN ('draft', 'ready') AND id IN (${PROPOSAL_FACTSHEET_IDS})
  `);
  return row?.n ?? 0;
}

interface ProposalRow {
  factsheet_id: string; status: FactsheetStatus; notes: string | null;
  fact_type: keyof typeof RELATION_BY_FACT; confidence: Confidence;
  p1_id: string; p1_given: string | null; p1_surname: string | null; p1_deleted: string | null; p1_birth: number | null; p1_death: number | null;
  p2_id: string; p2_given: string | null; p2_surname: string | null; p2_deleted: string | null; p2_birth: number | null; p2_death: number | null;
  item_id: string | null; item_title: string | null; item_url: string | null;
  thread_id: string | null; thread_title: string | null;
  created_at: string; updated_at: string;
}

const yearOf = (sort: number | null) => (sort ? Math.floor(sort / 10000) || null : null);
const fullName = (given: string | null, surname: string | null) =>
  [given, surname].map((s) => s?.trim()).filter(Boolean).join(' ') || null;

/** The tool appends the source id to the evidence; the source is shown on its own. */
export function proposalEvidence(notes: string | null): string {
  return (notes ?? '').replace(/\s*\(source: [^()\s]+\)\s*$/, '').trim();
}

export async function listRelationshipProposals(
  db: Database,
  opts: { factsheetIds?: string[]; statuses?: FactsheetStatus[] } = {},
): Promise<RelationshipProposal[]> {
  const rows = await db.all<ProposalRow>(sql`
    SELECT fs.id AS factsheet_id, fs.status, fs.notes, f.fact_type, f.confidence,
           p1.id AS p1_id, n1.given_name AS p1_given, n1.surname AS p1_surname, COALESCE(p1.deleted_at, p1.ruled_out_at) AS p1_deleted,
           s1.birth_date_sort AS p1_birth, s1.death_date_sort AS p1_death,
           p2.id AS p2_id, n2.given_name AS p2_given, n2.surname AS p2_surname, COALESCE(p2.deleted_at, p2.ruled_out_at) AS p2_deleted,
           s2.birth_date_sort AS p2_birth, s2.death_date_sort AS p2_death,
           ri.id AS item_id, ri.title AS item_title, ri.url AS item_url,
           fs.created_thread_id AS thread_id, t.title AS thread_title,
           fs.created_at, fs.updated_at
    FROM factsheets fs
    JOIN research_facts f ON f.id = (
      SELECT first_f.id FROM research_facts first_f
      JOIN persons first_p ON first_p.id = first_f.fact_value
      WHERE first_f.factsheet_id = fs.id AND first_f.person_id IS NOT NULL
        AND first_f.fact_type IN (${RELATIVE_TYPES_SQL})
      ORDER BY first_f.created_at, first_f.id LIMIT 1
    )
    JOIN persons p1 ON p1.id = f.person_id
    JOIN persons p2 ON p2.id = f.fact_value
    LEFT JOIN person_names n1 ON n1.id = (SELECT id FROM person_names WHERE person_id = p1.id AND is_primary = 1 LIMIT 1)
    LEFT JOIN person_names n2 ON n2.id = (SELECT id FROM person_names WHERE person_id = p2.id AND is_primary = 1 LIMIT 1)
    LEFT JOIN person_summary s1 ON s1.person_id = p1.id
    LEFT JOIN person_summary s2 ON s2.person_id = p2.id
    LEFT JOIN research_items ri ON ri.id = f.research_item_id
    LEFT JOIN research_threads t ON t.id = fs.created_thread_id
    WHERE fs.entity_type = 'family_unit'
      ${opts.factsheetIds ? sql`AND fs.id IN (SELECT value FROM json_each(${JSON.stringify(opts.factsheetIds)}))` : sql``}
      ${opts.statuses ? sql`AND fs.status IN (${sql.join(opts.statuses.map((s) => sql`${s}`), sql`, `)})` : sql``}
    ORDER BY fs.updated_at DESC, fs.id
  `);
  return rows.map((r) => ({
    factsheetId: r.factsheet_id,
    status: r.status,
    relation: RELATION_BY_FACT[r.fact_type],
    person1: { id: r.p1_id, name: fullName(r.p1_given, r.p1_surname), birthYear: yearOf(r.p1_birth), deathYear: yearOf(r.p1_death), inTree: !r.p1_deleted },
    person2: { id: r.p2_id, name: fullName(r.p2_given, r.p2_surname), birthYear: yearOf(r.p2_birth), deathYear: yearOf(r.p2_death), inTree: !r.p2_deleted },
    evidence: proposalEvidence(r.notes),
    confidence: r.confidence,
    sourceItemId: r.item_id,
    sourceTitle: r.item_title,
    sourceUrl: r.item_url,
    threadId: r.thread_id,
    threadTitle: r.thread_title,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export async function getRelationshipProposal(db: Database, factsheetId: string): Promise<RelationshipProposal | null> {
  return (await listRelationshipProposals(db, { factsheetIds: [factsheetId] }))[0] ?? null;
}

/** The proposal was already accepted, declined or replaced. */
export class ProposalClosedError extends Error {
  constructor(public status: FactsheetStatus) {
    super(`This proposal is already ${status === 'dismissed' ? 'declined' : 'closed'}`);
    this.name = 'ProposalClosedError';
  }
}

interface ProposalDecision {
  factsheetId: string;
  actorId: string;
  /** Used when the proposal itself was not made in a thread. */
  threadId?: string | null;
}

/**
 * Close a proposal whose relationship is now in the tree. Call it in the
 * transaction that wrote the relationship.
 */
export async function markProposalAccepted(
  db: Database,
  proposal: RelationshipProposal,
  input: ProposalDecision & { familyId: string },
): Promise<void> {
  const now = new Date().toISOString();
  await db.run(sql`
    UPDATE factsheets SET status = 'merged', promoted_at = ${now}, updated_at = ${now} WHERE id = ${proposal.factsheetId}
  `);
  await db.run(sql`
    UPDATE research_facts SET accepted = 1, updated_at = ${now} WHERE factsheet_id = ${proposal.factsheetId}
  `);
  await recordEvent(db, {
    threadId: proposal.threadId ?? input.threadId ?? null,
    eventType: 'note_added',
    actorId: input.actorId,
    factsheetId: proposal.factsheetId,
    personId: proposal.person1.id,
    payload: { kind: 'relationship_accepted', relation: proposal.relation, person2Id: proposal.person2.id, familyId: input.familyId },
  });
}

/** Set a proposal aside. It stays in the database and can be reopened. */
export async function declineRelationshipProposal(db: Database, input: ProposalDecision): Promise<void> {
  await decide(db, input, ['draft', 'ready'], 'dismissed', 'relationship_declined');
}

/** Put a declined proposal back in the inbox. */
export async function reopenRelationshipProposal(db: Database, input: ProposalDecision): Promise<void> {
  await decide(db, input, ['dismissed'], 'draft', 'relationship_reopened');
}

async function decide(db: Database, input: ProposalDecision, from: FactsheetStatus[], to: FactsheetStatus, kind: string) {
  const proposal = await getRelationshipProposal(db, input.factsheetId);
  if (!proposal) throw new Error(`Factsheet ${input.factsheetId} is not a relationship proposal`);
  if (!from.includes(proposal.status)) throw new ProposalClosedError(proposal.status);
  await db.run(sql`
    UPDATE factsheets SET status = ${to}, updated_at = ${new Date().toISOString()} WHERE id = ${input.factsheetId}
  `);
  await recordEvent(db, {
    threadId: proposal.threadId ?? input.threadId ?? null,
    eventType: 'note_added',
    actorId: input.actorId,
    factsheetId: input.factsheetId,
    personId: proposal.person1.id,
    payload: { kind, relation: proposal.relation, person2Id: proposal.person2.id },
  });
}
