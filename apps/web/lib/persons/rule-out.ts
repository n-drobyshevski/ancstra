import { sql } from 'drizzle-orm';
import {
  clearRuledOut,
  cutRuledOutLinks,
  getBatchItems,
  readRows,
  rebuildClosureTable,
  recordItems,
  refreshSummaries,
  restoreRuledOutLinks,
  setRuledOut,
  startBatch,
  withFamilyTransaction,
  type Database,
  type FamilyDatabase,
} from '@ancstra/db';
import { declineRelationshipProposal, getRelationshipProposal, listRelationshipProposals, reopenRelationshipProposal } from '@ancstra/research';

/**
 * "Not ours" and back (see @ancstra/db ruled-out.ts). Everything the decision
 * takes away is in its change batch: the family links to people who stay, and
 * the open relationship proposals, which are declined with it.
 *
 * Both return who changed. The caller expires caches and logs.
 */

export interface RuledOutChange {
  changed: string[];
  /** Relationship proposals declined, or put back. */
  proposals: string[];
}

export async function ruleOutPeople(
  db: FamilyDatabase,
  input: { personIds: readonly string[]; reason?: string | null; actorId: string },
): Promise<RuledOutChange> {
  const now = new Date().toISOString();
  const result = await withFamilyTransaction(db, async (tx) => {
    const before = new Map((await readRows(tx, 'persons', input.personIds)).map((r) => [String(r.id), r]));
    const changed = await setRuledOut(tx, input.personIds, { reason: input.reason?.trim() || null, now });
    if (changed.length === 0) return { changed, proposals: [], relatives: [] };

    const batch = await startBatch(tx, {
      kind: 'rule_out',
      createdBy: input.actorId,
      createdAt: now,
      summary: `Marked ${changed.length} ${changed.length === 1 ? 'person' : 'people'} as not ours`,
    });
    await recordItems(tx, batch.id, changed.map((id) => ({
      tableName: 'persons', rowId: id, action: 'updated' as const, beforeJson: JSON.stringify(before.get(id)),
    })));
    const { cut, relativeIds } = await cutRuledOutLinks(tx, batch, changed);

    const about = new Set(changed);
    const research = tx as unknown as Database;
    const proposals = (await listRelationshipProposals(research, { statuses: ['draft', 'ready'] }))
      .filter((p) => about.has(p.person1.id) || about.has(p.person2.id))
      .map((p) => p.factsheetId);
    await recordItems(tx, batch.id, (await readRows(tx, 'factsheets', proposals)).map((r) => ({
      tableName: 'factsheets', rowId: String(r.id), action: 'updated' as const, beforeJson: JSON.stringify(r),
    })));
    for (const factsheetId of proposals) await declineRelationshipProposal(research, { factsheetId, actorId: input.actorId });
    return { changed, proposals, relatives: cut ? relativeIds : [] };
  });
  await relink(db, result.relatives);
  return { changed: result.changed, proposals: result.proposals };
}

/** `lost` counts family links that could not come back because someone else took the place. */
export async function bringBackPeople(
  db: FamilyDatabase,
  input: { personIds: readonly string[]; actorId: string },
): Promise<RuledOutChange & { lost: number }> {
  const now = new Date().toISOString();
  const result = await withFamilyTransaction(db, async (tx) => {
    const changed = await clearRuledOut(tx, input.personIds, now);
    const returning = new Set(changed);
    const batches = await tx.all<{ id: string }>(sql`
      SELECT id FROM change_batches
      WHERE kind = 'rule_out' AND undone_at IS NULL AND id IN (
        SELECT batch_id FROM change_batch_items
        WHERE table_name = 'persons' AND row_id IN (SELECT value FROM json_each(${JSON.stringify(changed)})))
      ORDER BY created_at DESC`);

    const relatives = new Set<string>();
    const proposals: string[] = [];
    let lost = 0;
    const research = tx as unknown as Database;
    for (const batch of batches) {
      const links = await restoreRuledOutLinks(tx, batch.id, returning, now);
      for (const id of links.relativeIds) relatives.add(id);
      lost += links.lost;
      for (const { rowId } of await getBatchItems(tx, batch.id, 'factsheets')) {
        const p = await getRelationshipProposal(research, rowId);
        if (p?.status !== 'dismissed' || !p.person1.inTree || !p.person2.inTree) continue;
        await reopenRelationshipProposal(research, { factsheetId: rowId, actorId: input.actorId });
        proposals.push(rowId);
      }
      if (!links.waiting) await tx.run(sql`UPDATE change_batches SET undone_at = ${now} WHERE id = ${batch.id}`);
    }
    return { changed, proposals, lost, relatives: [...relatives] };
  });
  await relink(db, result.relatives);
  return { changed: result.changed, proposals: result.proposals, lost: result.lost };
}

/** Family links changed: ancestor paths, relative counts and living status follow. */
async function relink(db: FamilyDatabase, personIds: string[]) {
  if (personIds.length === 0) return;
  await rebuildClosureTable(db);
  await refreshSummaries(db, personIds);
}
