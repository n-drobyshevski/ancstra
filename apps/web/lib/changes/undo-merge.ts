/**
 * Undo of a `merge_people` batch (kind `merge`).
 *
 * The batch holds the prior row of everything the merge changed: rows that
 * were repointed or retargeted ('updated'), duplicates it removed ('deleted',
 * with the full row), the kept person ('updated') and the merged-away person
 * (soft-deleted, 'deleted' with the row as it was). Undo is the inverse:
 *
 *  1. the two persons get their stored rows back (version and timestamps
 *     included, so the rows are exactly as before the merge);
 *  2. removed duplicates are inserted again from `before_json` (restoration,
 *     not deletion), parents before dependents;
 *  3. every repointed row gets its old values back.
 *
 * Nothing is deleted. Before anything is written, the state the rows have now
 * goes into a new `undo` batch.
 *
 * It refuses, changing nothing, when anything it would overwrite changed since
 * the merge: the kept person's version or `updated_at`, the merged person no
 * longer deleted, a repointed row that points somewhere else now, an edited
 * name or event, or a removed duplicate that exists again.
 */
import { sql } from 'drizzle-orm';
import {
  getBatchItems,
  rebuildClosureTable,
  recordItems,
  refreshRelatedSummaries,
  refreshSummary,
  startBatch,
  withFamilyTransaction,
  type BatchItem,
  type FamilyDatabase,
  type StoredItem,
} from '@ancstra/db';
import { MERGE_COMPOSITE_KEYS, MERGE_RULES } from '@/lib/persons/merge-people';
import { loadUndoableBatch, type UndoActor, type UndoBlocked, type UndoSuccess } from './undo-batch';
import { insertFromBefore, parseBefore, readRowsJson, RESTORE_ORDER, updateFromBefore } from './restore-rows';

type Row = Record<string, unknown>;

const refColumns = (table: string) =>
  Object.keys(MERGE_RULES).filter((k) => k.startsWith(`${table}.`)).map((k) => k.slice(table.length + 1));

const byOrder = (a: StoredItem, b: StoredItem) =>
  (RESTORE_ORDER as readonly string[]).indexOf(a.tableName) - (RESTORE_ORDER as readonly string[]).indexOf(b.tableName);

/** Where the live row of an item is (composite join tables: row id `other|person`). */
function locate(item: StoredItem, keepId: string, mergeId: string) {
  const otherCol = MERGE_COMPOSITE_KEYS[item.tableName];
  if (otherCol) {
    const [otherId] = item.rowId.split('|');
    const person = item.action === 'deleted' ? mergeId : keepId;
    return sql`${sql.raw(otherCol)} = ${otherId} AND person_id = ${person}`;
  }
  return sql`id = ${item.rowId}`;
}

export async function undoMerge(db: FamilyDatabase, batchId: string, actor: UndoActor): Promise<UndoSuccess | UndoBlocked> {
  let ids = null as { keepId: string; mergeId: string } | null;
  const outcome = await withFamilyTransaction(db, async (tx): Promise<UndoSuccess | UndoBlocked> => {
    const batch = await loadUndoableBatch(tx, batchId);
    const items = await getBatchItems(tx, batchId);
    const keepItem = items.find((i) => i.tableName === 'persons' && i.action === 'updated');
    const mergeItem = items.find((i) => i.tableName === 'persons' && i.action === 'deleted');
    if (!keepItem || !mergeItem) return { undone: false, blockers: ['This merge batch is incomplete and cannot be undone.'] };
    const keepId = keepItem.rowId; const mergeId = mergeItem.rowId;
    ids = { keepId, mergeId };

    const live = async (item: StoredItem): Promise<Row | null> =>
      (await readRowsJson(tx, item.tableName, locate(item, keepId, mergeId)))[0] ?? null;

    // Blockers.
    const blockers: string[] = [];
    const keepBefore = parseBefore(keepItem.beforeJson);
    const keepNow = await live(keepItem);
    if (!keepNow || keepNow.deleted_at || Number(keepNow.version) !== Number(keepBefore.version) + 1 || keepNow.updated_at !== batch.createdAt) {
      blockers.push(`Person ${keepId} was changed after the merge (or deleted); undo is no longer safe.`);
    }
    const mergeNow = await live(mergeItem);
    if (!mergeNow || mergeNow.deleted_at !== batch.createdAt) blockers.push(`Person ${mergeId} is no longer in the state the merge left it.`);

    const nowRows = new Map<StoredItem, Row | null>();
    for (const item of items) {
      if (item === keepItem || item === mergeItem) continue;
      const cur = await live(item);
      nowRows.set(item, cur);
      const before = parseBefore(item.beforeJson);
      if (item.action === 'deleted') {
        if (cur) blockers.push(`${item.tableName} ${item.rowId} removed by the merge exists again; undo would duplicate it.`);
        continue;
      }
      if (!cur) { blockers.push(`${item.tableName} ${item.rowId} changed by the merge no longer exists.`); continue; }
      for (const col of refColumns(item.tableName)) {
        if (col in before && cur[col] !== before[col] && cur[col] !== keepId) blockers.push(`${item.tableName} ${item.rowId} points somewhere else now (${col}).`);
      }
      if ('version' in before && Number(cur.version) !== Number(before.version)) blockers.push(`${item.tableName} ${item.rowId} was edited after the merge.`);
      if ('updated_at' in before && cur.updated_at !== before.updated_at && cur.updated_at !== batch.createdAt) blockers.push(`${item.tableName} ${item.rowId} was edited after the merge.`);
    }
    if (blockers.length > 0) return { undone: false, blockers: blockers.slice(0, 20) };

    // The state right before the undo goes into the undo batch first.
    const undo = await startBatch(tx, {
      kind: 'undo', createdBy: actor.userId, tokenId: actor.tokenId, undoesBatchId: batchId, summary: `Undo of "${batch.summary}"`,
    });
    const record: BatchItem[] = [
      { tableName: 'persons', rowId: keepId, action: 'updated', beforeJson: JSON.stringify(keepNow) },
      { tableName: 'persons', rowId: mergeId, action: 'updated', beforeJson: JSON.stringify(mergeNow) },
    ];
    for (const item of items) {
      if (item === keepItem || item === mergeItem) continue;
      const cur = nowRows.get(item);
      if (item.action === 'deleted') record.push({ tableName: item.tableName, rowId: item.rowId, action: 'created' });
      else if (cur) record.push({ tableName: item.tableName, rowId: item.rowId, action: 'updated', beforeJson: JSON.stringify(cur) });
    }
    await recordItems(tx, undo.id, record);

    // 1. The persons, exactly as stored.
    await updateFromBefore(tx, 'persons', keepBefore, sql`id = ${keepId}`, ['id']);
    await updateFromBefore(tx, 'persons', parseBefore(mergeItem.beforeJson), sql`id = ${mergeId}`, ['id']);
    // 2. Removed duplicates go back, parents first.
    const removed = items.filter((i) => i.action === 'deleted' && i !== mergeItem).sort(byOrder);
    for (const item of removed) await insertFromBefore(tx, item.tableName, parseBefore(item.beforeJson));
    // 3. Repointed rows get their old values.
    const changed = items.filter((i) => i.action === 'updated' && i !== keepItem).sort(byOrder);
    for (const item of changed) {
      await updateFromBefore(tx, item.tableName, parseBefore(item.beforeJson), locate(item, keepId, mergeId), item.tableName in MERGE_COMPOSITE_KEYS ? [] : ['id']);
    }
    await tx.run(sql`UPDATE change_batches SET undone_at = ${new Date().toISOString()} WHERE id = ${batchId}`);
    return { undone: true, undoBatchId: undo.id, removed: { persons: 0, families: 0, childLinks: 0 }, restored: changed.length + removed.length + 2 };
  });

  if (outcome.undone && ids) {
    await rebuildClosureTable(db);
    await refreshSummary(db, ids.mergeId);
    await refreshRelatedSummaries(db, ids.keepId);
    await refreshRelatedSummaries(db, ids.mergeId);
  }
  return outcome;
}
