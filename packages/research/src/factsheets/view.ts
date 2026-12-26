import { sql } from 'drizzle-orm';
import type { Confidence, Database, FactsheetStatus } from '@ancstra/db';
import { namePersons, type NamedPerson } from '../threads/overview';
import { getClusterEdgeCount, getClusterMembers, getClusterMembership, type ClusterMember } from './cluster';
import { linkProblems, loadPromotionGroup, type LinkProblem } from './cluster-families';
import { getFactsheetCluster, getFactsheetLinks, suggestFactsheetLinks } from './links';
import { withRelativesInTree } from './promote';
import { listFactsheetsWithCounts } from './queries';
import { getRelationshipProposal, PROPOSAL_FACTSHEET_IDS, type RelationshipProposal } from './relationship-proposals';
import { reviewFactsheet, type Issue } from './review';
import { loadFactsheetFacts, unresolvedConflictsOf } from './validation';

/** Read model of one factsheet for its page: names and titles instead of ids. */

export interface FactView {
  id: string;
  type: string;
  value: string;
  confidence: Confidence;
  /** true = chosen in a conflict, false = set aside, null = nobody decided. */
  accepted: boolean | null;
  contested: boolean;
  quote: string | null;
  source: { id: string; title: string; url: string | null } | null;
}

/** What the linked factsheet is to this one. */
export type LinkedAs = 'parent' | 'child' | 'spouse' | 'partner' | 'sibling';

export interface FactsheetLinkView {
  id: string;
  as: LinkedAs;
  factsheet: { id: string; title: string; status: FactsheetStatus };
  /** Kept so that a removed link can be put back as it was. */
  sourceFactId: string | null;
  confidence: Confidence;
}

/** A factsheet whose name matches a relative named in a fact. */
export interface LinkSuggestionView {
  as: LinkedAs;
  factsheet: { id: string; title: string };
  factId: string;
  value: string;
}

/** People added to the tree together; they can only be taken out together. */
export type TreeCluster =
  | { kind: 'members'; members: ClusterMember[]; edgeCount: { families: number; children: number } }
  /** Added before clusters were recorded: it cannot be undone as one. */
  | { kind: 'legacy' };

export interface ClusterMemberView {
  id: string;
  title: string;
  /** Why it cannot be added to the tree yet. */
  blocked: 'no_facts' | 'conflicts' | null;
}

export interface FactsheetView {
  id: string;
  title: string;
  entityType: 'person' | 'couple' | 'family_unit';
  status: FactsheetStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  thread: { id: string; title: string } | null;
  /** The person this factsheet became in the tree. */
  person: { id: string; name: string | null } | null;
  facts: FactView[];
  /** Points on which facts disagree and nobody has decided. */
  conflicts: Array<{ factType: string; factIds: string[] }>;
  links: FactsheetLinkView[];
  /** Set when the factsheet asks about two people already in the tree. */
  proposal: RelationshipProposal | null;
  /** Findings of the review; empty once the factsheet is closed. */
  checks: Array<Issue & { person: NamedPerson | null }>;
  suggestions: LinkSuggestionView[];
  treeCluster: TreeCluster | null;
  /** This factsheet and the open ones linked to it, when there is more than one. */
  cluster: ClusterMemberView[];
  /** Linked factsheets whose people are in the tree: whoever is added now is linked to them. */
  relatives: Array<{ id: string; title: string }>;
  /** Links that cannot be a family, when only this factsheet is added and when the linked ones are too. */
  linkProblems: { alone: LinkProblem[]; together: LinkProblem[] };
}

const linkedGroups = async (db: Database, id: string) => {
  const near = await withRelativesInTree(db, id);
  return {
    relatives: near.slice(1),
    alone: await loadPromotionGroup(db, near),
    together: await loadPromotionGroup(db, await getFactsheetCluster(db, id)),
  };
};

const toUrl = (url: string | null) => (url && /^https?:\/\//i.test(url) ? url : null);

export async function getFactsheetView(db: Database, id: string): Promise<FactsheetView | null> {
  const [sheet] = await db.all<{
    id: string; title: string; entityType: FactsheetView['entityType']; status: FactsheetStatus; notes: string | null;
    createdAt: string; updatedAt: string; personId: string | null; threadId: string | null; threadTitle: string | null;
  }>(sql`
    SELECT f.id, f.title, f.entity_type AS entityType, f.status, f.notes, f.created_at AS createdAt, f.updated_at AS updatedAt,
           f.promoted_person_id AS personId, t.id AS threadId, t.title AS threadTitle
    FROM factsheets f LEFT JOIN research_threads t ON t.id = f.created_thread_id
    WHERE f.id = ${id}
  `);
  if (!sheet) return null;
  const open = sheet.status === 'draft' || sheet.status === 'ready';

  const [factRows, links, proposal, groups, suggested, membership] = await Promise.all([
    db.all<{
      id: string; type: string; value: string; confidence: Confidence; accepted: number | null; contested: number | null; quote: string | null;
      sourceId: string | null; sourceTitle: string | null; sourceUrl: string | null;
    }>(sql`
      SELECT f.id, f.fact_type AS type, f.fact_value AS value, f.confidence, f.accepted, f.contested, f.quote,
             i.id AS sourceId, i.title AS sourceTitle, i.url AS sourceUrl
      FROM research_facts f LEFT JOIN research_items i ON i.id = f.research_item_id
      WHERE f.factsheet_id = ${id} ORDER BY f.created_at, f.id
    `),
    getFactsheetLinks(db, id),
    getRelationshipProposal(db, id),
    open ? linkedGroups(db, id) : null,
    open ? suggestFactsheetLinks(db, id) : [],
    sheet.status === 'promoted' ? getClusterMembership(db, id) : ({ kind: 'no' } as const),
  ]);
  const members = groups?.together.toCreate ?? [];
  const review = open && !proposal ? await reviewFactsheet(db, id) : { blocking: [], warnings: [] };
  const checks = [...review.blocking, ...review.warnings];

  const others = new Map((await db.all<FactsheetLinkView['factsheet']>(sql`
    SELECT id, title, status FROM factsheets
    WHERE id IN (SELECT value FROM json_each(${JSON.stringify(links.flatMap((l) => [l.fromFactsheetId, l.toFactsheetId]))}))
  `)).map((s) => [s.id, s]));
  const factsOf = await loadFactsheetFacts(db, [...new Set([id, ...members])]);
  const people = await namePersons(db, [...new Set([sheet.personId, ...checks.map((c) => c.personId)])].filter((p) => p != null));
  const person = sheet.personId ? people.get(sheet.personId) : undefined;
  const treeCluster: TreeCluster | null = membership.kind === 'precise'
    ? { kind: 'members', members: await getClusterMembers(db, membership.clusterPromotionId), edgeCount: await getClusterEdgeCount(db, membership.clusterPromotionId) }
    : membership.kind === 'legacy' ? { kind: 'legacy' } : null;

  return {
    id: sheet.id,
    title: sheet.title,
    entityType: sheet.entityType,
    status: sheet.status,
    notes: sheet.notes,
    createdAt: sheet.createdAt,
    updatedAt: sheet.updatedAt,
    thread: sheet.threadId ? { id: sheet.threadId, title: sheet.threadTitle ?? '' } : null,
    person: person ? { id: person.id, name: person.name } : null,
    facts: factRows.map((f) => ({
      id: f.id,
      type: f.type,
      value: f.value,
      confidence: f.confidence,
      accepted: f.accepted === null ? null : f.accepted === 1,
      contested: f.contested === 1,
      quote: f.quote?.trim() || null,
      source: f.sourceId ? { id: f.sourceId, title: f.sourceTitle ?? '', url: toUrl(f.sourceUrl) } : null,
    })),
    conflicts: unresolvedConflictsOf(factsOf.get(id) ?? []).map((c) => ({ factType: c.factType, factIds: c.facts.map((f) => f.id) })),
    links: links.flatMap((l): FactsheetLinkView[] => {
      const mineIsFrom = l.fromFactsheetId === id;
      const factsheet = others.get(mineIsFrom ? l.toFactsheetId : l.fromFactsheetId);
      if (!factsheet) return [];
      const as: LinkedAs = l.relationshipType === 'parent_child' ? (mineIsFrom ? 'child' : 'parent') : l.relationshipType;
      return [{ id: l.id, as, factsheet, sourceFactId: l.sourceFactId, confidence: l.confidence }];
    }),
    proposal,
    checks: checks.map((c) => ({ ...c, person: (c.personId && people.get(c.personId)) || null })),
    suggestions: suggested.map((l) => ({
      as: l.role, factsheet: { id: l.suggestedFactsheetId, title: l.suggestedFactsheetTitle }, factId: l.factId, value: l.factValue,
    })),
    treeCluster,
    cluster: members.length < 2 ? [] : members.map((member) => {
      const facts = factsOf.get(member) ?? [];
      return { id: member, title: groups!.together.titles.get(member) ?? '', blocked: facts.length === 0 ? 'no_facts' : unresolvedConflictsOf(facts).length > 0 ? 'conflicts' : null };
    }),
    relatives: (groups?.relatives ?? []).flatMap((r) => others.get(r) ?? []).map((s) => ({ id: s.id, title: s.title })),
    linkProblems: { alone: groups ? linkProblems(groups.alone) : [], together: groups ? linkProblems(groups.together) : [] },
  };
}

export interface SpareFact {
  id: string;
  type: string;
  value: string;
  confidence: Confidence;
  personName: string | null;
  sourceTitle: string | null;
}

const SPARE_LIMIT = 200;

/** Saved facts that are on no factsheet yet, newest first. */
export async function listSpareFacts(db: Database): Promise<SpareFact[]> {
  const rows = await db.all<Omit<SpareFact, 'personName'> & { personId: string | null }>(sql`
    SELECT f.id, f.fact_type AS type, f.fact_value AS value, f.confidence, f.person_id AS personId, i.title AS sourceTitle
    FROM research_facts f LEFT JOIN research_items i ON i.id = f.research_item_id
    WHERE f.factsheet_id IS NULL AND (f.accepted IS NULL OR f.accepted = 1)
    ORDER BY f.created_at DESC, f.id LIMIT ${SPARE_LIMIT}
  `);
  const people = await namePersons(db, rows.flatMap((r) => r.personId ?? []));
  return rows.map(({ personId, ...r }) => ({ ...r, personName: (personId && people.get(personId)?.name) || null }));
}

export interface FactsheetEntry {
  id: string;
  title: string;
  status: FactsheetStatus;
  factCount: number;
  conflictCount: number;
}

/** Every factsheet about a person, most recently changed first. Relationship proposals live in the inbox. */
export async function listFactsheetEntries(db: Database): Promise<FactsheetEntry[]> {
  const [sheets, proposals] = await Promise.all([
    listFactsheetsWithCounts(db),
    db.all<{ id: string }>(PROPOSAL_FACTSHEET_IDS),
  ]);
  const skip = new Set(proposals.map((p) => p.id));
  return sheets
    .filter((s) => !skip.has(s.id))
    .map(({ id, title, status, factCount, conflictCount }) => ({ id, title, status, factCount, conflictCount }));
}
