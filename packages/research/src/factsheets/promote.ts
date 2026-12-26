import { eq, sql } from 'drizzle-orm';
import {
  factsheets,
  families,
  children,
  addChildToFamily,
  refreshSummary,
  withFamilyTransaction,
} from '@ancstra/db';
import type { Database, FamilyDatabase } from '@ancstra/db';
import { isFactsheetPromotable } from './validation';
import { getFactsheetCluster } from './links';
import { ClusterFamilyError, groupBlockers, loadPromotionGroup, planClusterFamilies } from './cluster-families';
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

/** This factsheet and the ones linked to it whose people are in the tree. */
export async function withRelativesInTree(db: Database, factsheetId: string): Promise<string[]> {
  const rows = await db.all<{ id: string }>(sql`
    SELECT f.id FROM factsheets f
    JOIN persons p ON p.id = f.promoted_person_id AND p.deleted_at IS NULL
    WHERE f.id <> ${factsheetId} AND f.status IN ('promoted', 'merged') AND f.id IN (
      SELECT to_factsheet_id FROM factsheet_links WHERE from_factsheet_id = ${factsheetId}
      UNION SELECT from_factsheet_id FROM factsheet_links WHERE to_factsheet_id = ${factsheetId}
    )`);
  return [factsheetId, ...rows.map((r) => r.id)];
}

/**
 * Promote a cluster of linked factsheets as a family unit.
 * Creates persons for each factsheet, then the families and child links that
 * factsheet_links stand for (see `planClusterFamilies`). Members who are in
 * the tree already are not created again: the new people are linked to them.
 * With `onlyThis`, one person is created and linked to the relatives who are
 * in the tree; the other linked factsheets wait.
 *
 * Throws `ClusterFamilyError` when the links cannot be a family, such as a
 * child with more than two parents, and `FactsheetNotPromotableError` when a
 * factsheet has no facts or an open conflict. Nothing is written then.
 *
 * Bundle D 2026-05-25 changes:
 *   - Generates a shared `clusterPromotionId` UUID and stamps it on every
 *     member factsheet via `_promoteSingleFactsheetInTransaction`. This
 *     enables precise (non-heuristic) cluster detection via `getClusterMembership`.
 *   - Phase 1 (promote each member) + phase 2 (wire families/children) now
 *     run inside a SINGLE outer transaction so the
 *     entire cluster promotion is atomic. Prior behavior wrote families/children
 *     in a SEPARATE transaction — a correctness gap where phase-2 failure
 *     could leave half-promoted cluster members.
 */
export async function promoteFactsheetCluster(
  db: Database,
  rootFactsheetId: string,
  userId: string,
  threadId?: string | null,
  { onlyThis = false }: { onlyThis?: boolean } = {},
): Promise<PromoteClusterResult> {
  const clusterIds = onlyThis
    ? await withRelativesInTree(db, rootFactsheetId)
    : await getFactsheetCluster(db, rootFactsheetId);

  // Bundle D 2026-05-25: one UUID per cluster, stamped on every member
  // factsheet so getClusterMembership can resolve membership precisely
  // (replaces Bundle B's ±5s heuristic). See spec §3.1.
  const clusterPromotionId = crypto.randomUUID();
  const now = new Date().toISOString();
  const results: PromoteSingleResult[] = [];
  let familiesCreated = 0;
  let childLinksCreated = 0;
  const factsheetToPersonId = new Map<string, string>();

  // Bundle D 2026-05-25: phase 1 (promote each member) + phase 2 (wire
  // families/children) now share a single outer transaction so the whole
  // cluster is atomic. Prior behavior wrote families/children in a SEPARATE
  // transaction, which could leave a half-promoted cluster if phase 2 failed.
  // The helper hands us `tx`; every query below must use it (libsql pins one
  // connection/stream to it). It used to be BEGIN IMMEDIATE; on better-sqlite3
  // the helper issues a plain BEGIN, which behaves the same on one connection.
  await withFamilyTransaction(db as unknown as FamilyDatabase, async (txDb) => {
    const tx = txDb as unknown as Database;
    const group = await loadPromotionGroup(tx, clusterIds);
    const notReady: FactsheetNotPromotableError['blockers'] = [];
    // Someone in the tree is not added again, but may still bring in their relatives.
    const [root] = await tx.all<{ status: string }>(sql`SELECT status FROM factsheets WHERE id = ${rootFactsheetId}`);
    const rootInTree = root?.status === 'promoted' || root?.status === 'merged';
    for (const id of new Set([...(rootInTree ? [] : [rootFactsheetId]), ...group.toCreate])) {
      const check = await isFactsheetPromotable(tx, id);
      for (const reason of check.blockers) notReady.push({ factsheetId: id, title: group.titles.get(id) ?? id, reason });
    }
    if (notReady.length > 0) throw new FactsheetNotPromotableError(notReady);
    const blockers = groupBlockers(group);
    if (blockers.length > 0) throw new ClusterFamilyError(blockers);

    // Phase 1: promote each factsheet, stamping cluster_promotion_id.
    for (const fsId of group.toCreate) {
      const result = await _promoteSingleFactsheetInTransaction(
        tx,
        {
          factsheetId: fsId,
          mode: 'create',
          userId,
          threadId,
          skipValidation: true,
          clusterPromotionId,
        },
        now,
      );
      factsheetToPersonId.set(fsId, result.personId);
      results.push(result);
    }

    // Phase 2: write the families the links stand for.
    const personOf = (id: string) => factsheetToPersonId.get(id) ?? id;
    const touched = new Set(results.map((r) => r.personId));
    for (const planned of planClusterFamilies(group.links, group.tree)) {
      const partner1Id = planned.partner1 && personOf(planned.partner1);
      const partner2Id = planned.partner2 && personOf(planned.partner2);
      for (const id of [partner1Id, partner2Id]) if (id) touched.add(id);

      const familyId = planned.id ?? crypto.randomUUID();
      if (!planned.id) {
        await tx.insert(families)
          .values({
            id: familyId,
            partner1Id,
            partner2Id,
            relationshipType: 'unknown',
            validationStatus: 'confirmed',
            createdAt: now,
            updatedAt: now,
          })
          .run();
        familiesCreated++;
      } else if (planned.joins) {
        const joins = personOf(planned.joins);
        await tx.run(sql`
          UPDATE families
          SET partner1_id = COALESCE(partner1_id, ${joins}), partner2_id = COALESCE(partner2_id, ${joins}), updated_at = ${now}
          WHERE id = ${familyId}`);
      }

      for (const { person, from } of planned.children) {
        const childPersonId = personOf(person);
        touched.add(childPersonId);
        if (!from) {
          await tx.insert(children)
            .values({
              id: crypto.randomUUID(),
              familyId,
              personId: childPersonId,
              createdAt: now,
            })
            .run();
          childLinksCreated++;
        } else if (from !== familyId) {
          await tx.run(sql`UPDATE children SET family_id = ${familyId} WHERE family_id = ${from} AND person_id = ${childPersonId}`);
          await tx.run(sql`
            UPDATE families SET deleted_at = ${now}, updated_at = ${now}
            WHERE id = ${from} AND NOT EXISTS (SELECT 1 FROM children WHERE family_id = ${from})`);
        }
        await addChildToFamily(txDb, familyId, childPersonId);
      }
    }

    // Phase 3: lists, search filters and the duplicate check read people from
    // person_summary. Its counts of relatives need the families above.
    for (const personId of touched) await refreshSummary(txDb, personId);

    if (threadId) {
      for (const [factsheetId, personId] of factsheetToPersonId) {
        await recordEvent(tx, { threadId, eventType: 'factsheet_promoted', actorId: userId, factsheetId, personId });
      }
    }
  });

  return {
    personsCreated: results.length,
    familiesCreated,
    childLinksCreated,
    results,
  };
}
