import { eq, sql } from 'drizzle-orm';
import {
  addChildToFamily,
  factsheets,
  factsheetLinks,
  families,
  children,
  refreshSummary,
  withFamilyTransaction,
} from '@ancstra/db';
import type { Database, FamilyDatabase } from '@ancstra/db';
import { isFactsheetPromotable } from './validation';
import { PROPOSAL_FACTSHEET_IDS } from './relationship-proposals';
import { _createPersonFromFactsheet, _writeFactsheetEvidence } from './promote-helpers';
import { addEvent, recordEvent } from '../threads/events';

export interface PromoteSingleInput {
  factsheetId: string;
  mode: 'create' | 'merge';
  mergeTargetPersonId?: string;
  userId: string;
  /** Skip promotability validation for programmatic callers. */
  skipValidation?: boolean;
  /** When set, emits a 'factsheet_promoted' thread event after success. */
  threadId?: string | null;
  /**
   * Bundle D 2026-05-25: cluster identity stamp. When set, written to the
   * factsheets row's `cluster_promotion_id` column at promote time. Generated
   * by promoteFactsheetCluster (one UUID per cluster, shared across members).
   * Unused for solo promote. See spec §3.1.
   */
  clusterPromotionId?: string;
}

export interface PromoteSingleResult {
  personId: string;
  eventsCreated: number;
  sourcesCreated: number;
  mode: 'created' | 'merged';
}

export interface PromoteClusterResult {
  personsCreated: number;
  familiesCreated: number;
  childLinksCreated: number;
  results: PromoteSingleResult[];
}

/**
 * Inner transaction body for single-factsheet promote. Caller MUST have
 * opened a transaction; responsible for COMMIT/ROLLBACK.
 *
 * Used by:
 *   - public `promoteSingleFactsheet` (wraps with own transaction)
 *   - /repromote-force endpoint (one outer transaction wraps unmerge+promote)
 *
 * Behavior is identical to the previous inline body with one exception:
 *   - The events INSERT now sets `sourceFactsheetId` (Bundle C Task 1 added
 *     the column; this task populates it on every first-promote so we can
 *     later surface "promoted from factsheet X" + drive force-repromote).
 *
 * Does NOT call `refreshSummary` or emit thread events — those live in the
 * public wrapper so /repromote-force can choose when to fire them after the
 * combined outer transaction commits.
 *
 * The `now` ISO timestamp is threaded from the caller so unmerge + promote
 * inside the same outer transaction share a consistent timestamp.
 *
 * Bundle D Task 8 (2026-05-25): the data-creation phases (person + evidence)
 * are now delegated to the private helpers in `./promote-helpers` so the
 * Task 11 surgical-swap path in `/repromote-force` can reuse them. This
 * function retains responsibility for the factsheets-row state flip.
 */
export async function _promoteSingleFactsheetInTransaction(
  db: Database,
  input: PromoteSingleInput,
  now: string,
): Promise<PromoteSingleResult> {
  const mode = input.mode;
  let personId: string;

  if (mode === 'create') {
    personId = await _createPersonFromFactsheet(db, input.factsheetId, input.userId, now);
  } else {
    // mode === 'merge' — caller supplied the target person. Validation in the
    // public wrapper guarantees mergeTargetPersonId is set.
    personId = input.mergeTargetPersonId!;
  }

  const { eventsCreated, sourcesCreated } = await _writeFactsheetEvidence(
    db,
    input.factsheetId,
    personId,
    input.userId,
    now,
  );

  // Update factsheet status
  await db.update(factsheets)
    .set({
      status: (mode === 'create' ? 'promoted' : 'merged') as any,
      promotedPersonId: personId,
      promotedAt: now,
      // Bundle D 2026-05-25: write the cluster identity when caller is
      // promoteFactsheetCluster. NULL for solo promote.
      clusterPromotionId: input.clusterPromotionId ?? null,
      updatedAt: now,
    })
    .where(eq(factsheets.id, input.factsheetId))
    .run();

  return {
    personId,
    eventsCreated,
    sourcesCreated,
    mode: mode === 'create' ? 'created' : 'merged',
  };
}

/**
 * Promote a single factsheet to a person.
 * Mode 'create': creates a new person from the factsheet's facts.
 * Mode 'merge': adds new facts/events to an existing person.
 *
 * Bundle C Task 5 refactor: extracted `_promoteSingleFactsheetInTransaction`
 * so /repromote-force can compose unmerge+promote in one outer transaction.
 * The public signature and behavior of this wrapper are unchanged.
 */
export async function promoteSingleFactsheet(
  db: Database,
  input: PromoteSingleInput,
): Promise<PromoteSingleResult> {
  // Validate promotability (skip when caller has already validated)
  if (!input.skipValidation) {
    const check = await isFactsheetPromotable(db, input.factsheetId);
    if (!check.promotable) {
      const [sheet] = await db.select({ title: factsheets.title }).from(factsheets).where(eq(factsheets.id, input.factsheetId)).all();
      throw new FactsheetNotPromotableError(
        check.blockers.map((reason) => ({ factsheetId: input.factsheetId, title: sheet?.title ?? input.factsheetId, reason })),
      );
    }
  }

  if (input.mode === 'merge' && !input.mergeTargetPersonId) {
    throw new Error('mergeTargetPersonId required for merge mode');
  }

  // Fetch factsheet title once (needed for the thread event after success).
  const fsRows = await db.all<{ title: string }>(sql`
    SELECT title FROM factsheets WHERE id = ${input.factsheetId}
  `);
  const factsheetTitle = fsRows[0]?.title ?? input.factsheetId;

  const now = new Date().toISOString();
  let result: PromoteSingleResult;

  // withFamilyTransaction is atomic on libsql (file and HTTP) and better-sqlite3.
  result = await withFamilyTransaction(db as unknown as FamilyDatabase, (tx) =>
    _promoteSingleFactsheetInTransaction(tx as unknown as Database, input, now),
  );

  // Promotion creates/updates events + source_citations for this person, so
  // person_summary needs a refresh to reflect the new facets (has_source,
  // sources_count, completeness, dates/places).
  await refreshSummary(db, result.personId);

  // Emit thread event when a research thread is active. Fire-and-forget:
  // emission failure must never roll back a successful promotion.
  if (input.threadId) {
    try {
      await addEvent(db, {
        threadId: input.threadId,
        eventType: 'factsheet_promoted',
        actorId: input.userId,
        factsheetId: input.factsheetId,
        personId: result.personId,
        reason: `Promoted "${factsheetTitle}" to person`,
      });
    } catch (err) {
      console.warn('[promoteSingleFactsheet] thread event emission failed:', err);
    }
  }

  return result;
}

/** One or more factsheets cannot be promoted as they are. */
export class FactsheetNotPromotableError extends Error {
  constructor(public blockers: Array<{ factsheetId: string; title: string; reason: string }>) {
    super(`Factsheet not promotable: ${blockers.map((b) => `"${b.title}": ${b.reason}`).join('; ')}`);
    this.name = 'FactsheetNotPromotableError';
  }
}

export interface PromotableClusterMember {
  id: string;
  title: string;
  status: 'draft' | 'ready';
}

/**
 * The factsheets that "promote with linked factsheets" would add: everything
 * reachable from `rootId` through links between open (draft or ready)
 * factsheets. A linked factsheet that is already in the tree, dismissed or a
 * relationship proposal is not a member and does not lead further.
 */
export async function getPromotableCluster(db: Database, rootId: string): Promise<PromotableClusterMember[]> {
  const open = await db.all<PromotableClusterMember>(sql`
    SELECT id, title, status FROM factsheets
    WHERE status IN ('draft', 'ready') AND id NOT IN (${PROPOSAL_FACTSHEET_IDS})
  `);
  const byId = new Map(open.map((s) => [s.id, s]));
  const links = await db.all<{ a: string; b: string }>(sql`
    SELECT from_factsheet_id AS a, to_factsheet_id AS b FROM factsheet_links
  `);
  const members: PromotableClusterMember[] = [];
  const seen = new Set<string>();
  const queue = [rootId];
  while (queue.length > 0) {
    const id = queue.shift()!;
    const sheet = byId.get(id);
    if (seen.has(id) || !sheet) continue;
    seen.add(id);
    members.push(sheet);
    for (const l of links) {
      if (l.a === id) queue.push(l.b);
      else if (l.b === id) queue.push(l.a);
    }
  }
  return members;
}

interface PlannedFamily {
  /** Factsheet ids: none (siblings whose parents are unknown), one or two. */
  partners: string[];
  children: string[];
}

/**
 * The families a set of factsheet links describes. Two parents of one child
 * share one family; a child of someone with exactly one spouse in the set
 * joins that couple. Throws when a child has more than two parents or someone
 * would be their own ancestor.
 */
export function planClusterFamilies(
  links: Array<{ from: string; to: string; type: string }>,
  titleOf: (id: string) => string = (id) => id,
): PlannedFamily[] {
  const families: PlannedFamily[] = [];
  const couple = (a: string, b: string) => {
    const known = families.find((f) => f.partners.includes(a) && f.partners.includes(b));
    if (known) return known;
    const made: PlannedFamily = { partners: [a, b], children: [] };
    families.push(made);
    return made;
  };
  for (const l of links) if (l.type === 'spouse' || l.type === 'partner') couple(l.from, l.to);

  const parentsOf = new Map<string, Set<string>>();
  for (const l of links) {
    if (l.type !== 'parent_child') continue;
    parentsOf.set(l.to, (parentsOf.get(l.to) ?? new Set()).add(l.from));
  }
  const isAncestor = (id: string, of: string, seen = new Set<string>()): boolean =>
    [...(parentsOf.get(of) ?? [])].some((p) => p === id || (!seen.has(p) && isAncestor(id, p, seen.add(p))));

  const familyOfChild = new Map<string, PlannedFamily>();
  // Children with two parents first, so a single-parent child finds the couple.
  const byParents = [...parentsOf].sort((a, b) => b[1].size - a[1].size);
  for (const [child, set] of byParents) {
    const parents = [...set];
    const refuse = (reason: string) =>
      new FactsheetNotPromotableError([{ factsheetId: child, title: titleOf(child), reason }]);
    if (parents.length > 2) throw refuse('linked to more than two parents');
    if (parents.includes(child) || isAncestor(child, child)) throw refuse('linked as their own ancestor');
    let family: PlannedFamily | undefined;
    if (parents.length === 2) {
      family = couple(parents[0]!, parents[1]!);
    } else {
      const own = families.filter((f) => f.partners.includes(parents[0]!));
      family = own.length === 1 ? own[0] : own.find((f) => f.partners.length === 1);
      if (!family) families.push((family = { partners: [parents[0]!], children: [] }));
    }
    family.children.push(child);
    familyOfChild.set(child, family);
  }

  for (const l of links) {
    if (l.type !== 'sibling' || l.from === l.to) continue;
    const a = familyOfChild.get(l.from);
    const b = familyOfChild.get(l.to);
    if (a && b) {
      // Two groups with no parents are one group; known parents are left alone.
      if (a === b || a.partners.length > 0 || b.partners.length > 0) continue;
      for (const id of b.children) { a.children.push(id); familyOfChild.set(id, a); }
      families.splice(families.indexOf(b), 1);
      continue;
    }
    const family = a ?? b ?? { partners: [], children: [] };
    if (!a && !b) families.push(family);
    for (const id of [l.from, l.to]) {
      if (familyOfChild.has(id)) continue;
      family.children.push(id);
      familyOfChild.set(id, family);
    }
  }
  return families;
}

/**
 * Promote a factsheet and the open factsheets linked to it as one family:
 * a person for each (`getPromotableCluster`), then families and child links
 * from the factsheet links (`planClusterFamilies`), all in one transaction.
 *
 * Every member gets the same `cluster_promotion_id`, which is what lets
 * `unmergeFactsheetCluster` take the whole promotion back.
 *
 * Throws FactsheetNotPromotableError, and changes nothing, when a member has
 * an open conflict or no facts, or the links contradict each other.
 */
export async function promoteFactsheetCluster(
  db: Database,
  rootFactsheetId: string,
  userId: string,
  threadId?: string | null,
): Promise<PromoteClusterResult> {
  const members = await getPromotableCluster(db, rootFactsheetId);
  if (members.length === 0) {
    const check = await isFactsheetPromotable(db, rootFactsheetId);
    throw new FactsheetNotPromotableError([
      { factsheetId: rootFactsheetId, title: rootFactsheetId, reason: check.blockers.join('; ') || 'not open' },
    ]);
  }
  const titles = new Map(members.map((m) => [m.id, m.title]));
  const blockers: FactsheetNotPromotableError['blockers'] = [];
  for (const m of members) {
    const check = await isFactsheetPromotable(db, m.id);
    for (const reason of check.blockers) blockers.push({ factsheetId: m.id, title: m.title, reason });
  }
  if (blockers.length > 0) throw new FactsheetNotPromotableError(blockers);

  const links = (await db.select().from(factsheetLinks).all())
    .filter((l) => titles.has(l.fromFactsheetId) && titles.has(l.toFactsheetId))
    .map((l) => ({ from: l.fromFactsheetId, to: l.toFactsheetId, type: l.relationshipType as string }));
  const planned = planClusterFamilies(links, (id) => titles.get(id) ?? id);

  const clusterPromotionId = crypto.randomUUID();
  const now = new Date().toISOString();
  const results: PromoteSingleResult[] = [];
  const personOf = new Map<string, string>();
  let childLinksCreated = 0;

  // Every query below must use the handle the helper passes in: libsql pins
  // one connection to it.
  await withFamilyTransaction(db as unknown as FamilyDatabase, async (txDb) => {
    const tx = txDb as unknown as Database;
    for (const m of members) {
      const result = await _promoteSingleFactsheetInTransaction(
        tx,
        { factsheetId: m.id, mode: 'create', userId, threadId, skipValidation: true, clusterPromotionId },
        now,
      );
      personOf.set(m.id, result.personId);
      results.push(result);
    }

    const childLinks: Array<{ familyId: string; personId: string }> = [];
    for (const f of planned) {
      const familyId = crypto.randomUUID();
      await tx.insert(families)
        .values({
          id: familyId,
          partner1Id: f.partners[0] ? personOf.get(f.partners[0])! : null,
          partner2Id: f.partners[1] ? personOf.get(f.partners[1])! : null,
          relationshipType: 'unknown',
          validationStatus: 'confirmed',
          createdAt: now,
          updatedAt: now,
        })
        .run();
      for (const child of f.children) {
        const personId = personOf.get(child)!;
        await tx.insert(children)
          .values({ id: crypto.randomUUID(), familyId, personId, createdAt: now })
          .run();
        childLinks.push({ familyId, personId });
        childLinksCreated++;
      }
    }
    // Ancestor paths and person summaries: without them the new people have no
    // name in lists and no ancestors in the tree until something else is edited.
    for (const l of childLinks) await addChildToFamily(txDb, l.familyId, l.personId);
    for (const r of results) await refreshSummary(txDb, r.personId);

    if (threadId) {
      for (const m of members) {
        await recordEvent(tx, {
          threadId,
          eventType: 'factsheet_promoted',
          actorId: userId,
          factsheetId: m.id,
          personId: personOf.get(m.id)!,
        });
      }
    }
  });

  return {
    personsCreated: results.length,
    familiesCreated: planned.length,
    childLinksCreated,
    results,
  };
}
