import { sql } from 'drizzle-orm';
import { rebuildClosureTable, refreshSummary, withFamilyTransaction } from '@ancstra/db';
import type { Database, FamilyDatabase } from '@ancstra/db';
import { logReverseEvent } from '../audit/log-reverse-event';
import { ReasonRequiredError } from '../audit/reason';
import {
  getClusterMembership,
  getClusterMemberFactsheetIds,
  LegacyClusterNotSupportedError,
} from './cluster';
import { _unmergeFactsheetInTransaction } from './unmerge';

/**
 * Bundle D 2026-05-25 — atomic reverse of `promoteFactsheetCluster`.
 *
 * See: docs/superpowers/specs/2026-05-25-research-flow-unification-bundle-d-design.md §3.5.
 *
 * Deletes the families/children edges that span cluster members FIRST (FK
 * dependency: children → families → persons), then calls Bundle C's
 * `_unmergeFactsheetInTransaction` with `skipDirtyCheck: true` +
 * `skipClusterCheck: true` per cluster member — that helper does the actual
 * person + citation + name + event deletes plus the factsheet status revert.
 * Finally clears `cluster_promotion_id` so the unmerged factsheets are no
 * longer cluster-tagged and per-factsheet operations (solo-unmerge, detach,
 * patch) accept them again.
 *
 * Relatives from outside the group stay, with the families they share with it.
 *
 * One outer transaction wraps the whole operation — a mid-flight failure
 * rolls everything back and the cluster stays intact.
 */

export interface UnmergeFactsheetClusterInput {
  factsheetId: string;
  reason: string;
  actorId: string;
  threadId?: string | null;
}

export interface UnmergeFactsheetClusterResult {
  memberCount: number;
  clusterUnmergeId: string;
  clusterPromotionId: string;
}

/**
 * Thrown when `unmergeFactsheetCluster` is called on a factsheet whose
 * membership resolves to `kind: 'no'` — i.e. solo-promoted or unpromoted.
 * Callers should route through the per-factsheet `unmergeFactsheet` path
 * instead. Stays in this file (not vocab.ts) because it is a function-call
 * argument error, not a route-level cluster-op refusal that the UI binds
 * against.
 */
export class FactsheetNotPromotedAsClusterError extends Error {
  readonly kind = 'FactsheetNotPromotedAsCluster' as const;
  constructor(public readonly factsheetId: string) {
    super(
      `Factsheet ${factsheetId} is not a cluster member — use unmergeFactsheet ` +
        `for solo unmerge.`,
    );
    this.name = 'FactsheetNotPromotedAsClusterError';
  }
}

/**
 * Reverse a cluster promotion atomically.
 *
 * Returns the size of the cluster that was reversed plus the
 * `clusterUnmergeId` correlation id (one value, shared across all per-member
 * audit events so a future audit reader can re-group them).
 *
 * Throws:
 *   - `ReasonRequiredError`               — reason missing or empty.
 *   - `FactsheetNotPromotedAsClusterError` — membership is 'no' (solo / unpromoted).
 *   - `LegacyClusterNotSupportedError`     — membership is 'legacy'.
 */
export async function unmergeFactsheetCluster(
  db: Database,
  input: UnmergeFactsheetClusterInput,
): Promise<UnmergeFactsheetClusterResult> {
  const trimmed = input.reason?.trim() ?? '';
  if (trimmed.length === 0) {
    throw new ReasonRequiredError('unmergeFactsheetCluster', 'reason is required');
  }

  // 1. Resolve membership BEFORE opening a transaction. Cheap reads.
  const membership = await getClusterMembership(db, input.factsheetId);
  if (membership.kind === 'no') {
    throw new FactsheetNotPromotedAsClusterError(input.factsheetId);
  }
  if (membership.kind === 'legacy') {
    throw new LegacyClusterNotSupportedError(input.factsheetId);
  }
  const clusterPromotionId = membership.clusterPromotionId;

  // 2. Resolve all member factsheet IDs + their promoted_person_ids BEFORE
  //    any mutation. `_unmergeFactsheetInTransaction` clears
  //    promoted_person_id on the factsheet row, so we MUST capture the link
  //    upfront for the audit payloads.
  const memberIds = await getClusterMemberFactsheetIds(db, clusterPromotionId);
  if (memberIds.length === 0) {
    // Defensive — getClusterMembership returned 'precise' so at least the
    // input factsheet should be on this list. Treat the impossible-state as
    // "not a cluster".
    throw new FactsheetNotPromotedAsClusterError(input.factsheetId);
  }

  const memberPersonRows = await db.all<{
    id: string;
    promoted_person_id: string | null;
  }>(sql`
    SELECT id, promoted_person_id FROM factsheets
    WHERE cluster_promotion_id = ${clusterPromotionId}
  `);
  const personIdByFactsheet = new Map<string, string | null>();
  const memberPersonIds: string[] = [];
  for (const r of memberPersonRows) {
    personIdByFactsheet.set(r.id, r.promoted_person_id);
    if (r.promoted_person_id) memberPersonIds.push(r.promoted_person_id);
  }

  const clusterUnmergeId = crypto.randomUUID();
  const memberCount = memberIds.length;

  // 3. One transaction: every delete, factsheet revert and audit write must
  //    commit or roll back together (spec §3.5).
  await withFamilyTransaction(db as unknown as FamilyDatabase, async (txDb) => {
    const tx = txDb as unknown as Database;
    // Relatives who are not part of the group. They stay in the tree, so what
    // it stores about their ancestors and relatives has to be corrected below.
    let outside: string[] = [];
    if (memberPersonIds.length > 0) {
      const ids = sql`(SELECT value FROM json_each(${JSON.stringify(memberPersonIds)}))`;
      outside = (await tx.all<{ id: string }>(sql`
        SELECT id FROM (
          SELECT partner1_id AS id FROM families WHERE partner2_id IN ${ids}
          UNION SELECT partner2_id FROM families WHERE partner1_id IN ${ids}
          UNION SELECT c.person_id FROM children c JOIN families f ON f.id = c.family_id
            WHERE f.partner1_id IN ${ids} OR f.partner2_id IN ${ids}
          UNION SELECT f.partner1_id FROM families f JOIN children c ON c.family_id = f.id WHERE c.person_id IN ${ids}
          UNION SELECT f.partner2_id FROM families f JOIN children c ON c.family_id = f.id WHERE c.person_id IN ${ids}
        ) WHERE id IS NOT NULL AND id NOT IN ${ids}
      `)).map((r) => r.id);

      // Siblings whose parents are unknown sit in a family without partners.
      // It is the group's own when all its children are.
      const touching = await tx.all<{ id: string; shared: number }>(sql`
        SELECT id,
          (partner1_id IS NOT NULL AND partner1_id NOT IN ${ids})
          OR (partner2_id IS NOT NULL AND partner2_id NOT IN ${ids}) AS shared
        FROM families WHERE partner1_id IN ${ids} OR partner2_id IN ${ids}
        UNION ALL
        SELECT f.id, 0 FROM families f
        WHERE f.partner1_id IS NULL AND f.partner2_id IS NULL
          AND f.id IN (SELECT family_id FROM children WHERE person_id IN ${ids})
          AND NOT EXISTS (SELECT 1 FROM children c WHERE c.family_id = f.id AND c.person_id NOT IN ${ids})
      `);
      const own = sql`(SELECT value FROM json_each(${JSON.stringify(touching.filter((f) => !f.shared).map((f) => f.id))}))`;
      const shared = sql`(SELECT value FROM json_each(${JSON.stringify(touching.filter((f) => f.shared).map((f) => f.id))}))`;

      // 3a. The group's own families go, with everyone's child links in them.
      //     FK dependency order: children before families before persons.
      await tx.run(sql`DELETE FROM children WHERE person_id IN ${ids} OR family_id IN ${own}`);
      await tx.run(sql`DELETE FROM families WHERE id IN ${own}`);

      // 3b. A family with a partner from outside the group stays for the
      //     children it still has; only the member leaves it.
      await tx.run(sql`
        UPDATE families
        SET partner1_id = CASE WHEN partner1_id IN ${ids} THEN NULL ELSE partner1_id END,
            partner2_id = CASE WHEN partner2_id IN ${ids} THEN NULL ELSE partner2_id END
        WHERE id IN ${shared}
      `);
      await tx.run(sql`
        DELETE FROM families WHERE id IN ${shared} AND NOT EXISTS (SELECT 1 FROM children WHERE family_id = families.id)
      `);
    }

    // 3c. Per-member: call the Bundle C inner unmerge with both flags set so
    //     it (i) does not refuse dirty persons, (ii) does not refuse cluster
    //     members (we ARE the cluster-level driver). The helper clears
    //     promoted_person_id and reverts the factsheet status.
    for (const memberId of memberIds) {
      await _unmergeFactsheetInTransaction(tx, {
        factsheetId: memberId,
        skipDirtyCheck: true,
        skipClusterCheck: true,
      });
    }

    if (outside.length > 0) {
      await rebuildClosureTable(txDb);
      for (const id of outside) await refreshSummary(txDb, id);
    }

    // 3d. Clear cluster_promotion_id on every member. Without this the
    //     factsheets would still resolve to `kind: 'precise'` on a fresh
    //     `getClusterMembership` call, blocking subsequent per-factsheet
    //     operations (solo-unmerge, detach, patch). The cluster is gone.
    const now = new Date().toISOString();
    await tx.run(sql`
      UPDATE factsheets
      SET cluster_promotion_id = NULL,
          updated_at = ${now}
      WHERE cluster_promotion_id = ${clusterPromotionId}
    `);

    // 3e. Per-member audit event. `clusterUnmergeId` is shared across all
    //     events so a downstream reader can re-group. The person is gone, so
    //     their id (captured at step 2) goes into the payload.
    for (const memberId of memberIds) {
      await logReverseEvent({
        db: tx,
        eventType: 'factsheet_unmerged',
        reason: trimmed,
        actorId: input.actorId,
        threadId: input.threadId ?? null,
        factsheetId: memberId,
        payload: {
          previousPersonId: personIdByFactsheet.get(memberId) ?? null,
          clusterUnmergeId,
          clusterPromotionId,
          clusterSize: memberCount,
        },
      });
    }
  });

  return { memberCount, clusterUnmergeId, clusterPromotionId };
}
