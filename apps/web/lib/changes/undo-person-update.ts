/**
 * Undo of an `update_person` batch (kind `person_update`).
 *
 * The batch holds the prior row of the person, of the primary name and of each
 * birth/death event it changed ('updated', with `before_json`) or removed
 * because nothing was left in it ('deleted'), and the ids of
 * the rows it inserted: birth/death events that did not exist, and the source
 * plus person citation a `source_id` made ('created').
 *
 * Undo puts the old values back and removes the rows the update created. That
 * removal is the only DELETE: the full row goes into the undo batch first
 * (`before_json`), so nothing is lost. The person's `version` is raised again
 * rather than reset, so a client holding an older version is still refused.
 *
 * It refuses, changing nothing, when anything was edited since: the person's
 * version or `updated_at` differ from what the update left, a restored event
 * or name changed, or a row outside the batch refers to a row it created
 * (a citation on a new event, another citation of the new source).
 */
import { sql } from 'drizzle-orm';
import {
  getBatchItems,
  recordItems,
  refreshSummary,
  startBatch,
  syncUnconfirmedGroups,
  withFamilyTransaction,
  type BatchItem,
  type FamilyDatabase,
  type StoredBatch,
  type StoredItem,
} from '@ancstra/db';
import { BATCH_REFERENCES, loadUndoableBatch, type UndoActor, type UndoBlocked, type UndoSuccess } from './undo-batch';
import { insertFromBefore, parseBefore, readRowsJson, updateFromBefore } from './restore-rows';

const row = (r: Record<string, unknown>) => JSON.stringify(r);

/** Tables the update restores in place, and the columns that are not copied back. */
const RESTORE_COLUMNS: Record<string, { exclude: string[] }> = {
  persons: { exclude: ['id', 'version', 'updated_at'] },
  person_names: { exclude: ['id'] },
  events: { exclude: ['id'] },
};
const DELETE_ORDER = ['source_citations', 'sources', 'events'] as const;

async function current(tx: FamilyDatabase, table: string, id: string): Promise<Record<string, unknown> | null> {
  return (await readRowsJson(tx, table, sql`id = ${id}`))[0] ?? null;
}

async function blockersOf(tx: FamilyDatabase, batch: StoredBatch, items: readonly StoredItem[]): Promise<string[]> {
  const blockers: string[] = [];
  for (const item of items) {
    const now = await current(tx, item.tableName, item.rowId);
    if (item.action === 'updated') {
      const before = parseBefore(item.beforeJson);
      if (!now) { blockers.push(`${item.tableName} ${item.rowId} no longer exists.`); continue; }
      if (item.tableName === 'persons') {
        if (now.deleted_at) blockers.push(`Person ${item.rowId} was deleted afterwards.`);
        else if (Number(now.version) !== Number(before.version) + 1 || now.updated_at !== batch.createdAt) {
          blockers.push(`Person ${item.rowId} was edited after this batch (now version ${now.version}); it can no longer be undone safely.`);
        }
      } else if (item.tableName === 'person_names') {
        if (Number(now.version) !== Number(before.version)) blockers.push(`The name ${item.rowId} was edited after this batch.`);
      } else if (item.tableName === 'events') {
        if (now.updated_at !== batch.createdAt) blockers.push(`Event ${item.rowId} was edited after this batch.`);
      }
    } else if (item.action === 'deleted') {
      if (now) blockers.push(`${item.tableName} ${item.rowId} exists again.`);
    } else if (item.action === 'created') {
      if (!now) blockers.push(`${item.tableName} ${item.rowId} created by this batch no longer exists.`);
      else if (item.tableName === 'events' && now.updated_at !== batch.createdAt) blockers.push(`Event ${item.rowId} was edited after this batch.`);
    }
  }
  // Rows outside the batch that refer to rows it created.
  const created = new Map<string, string[]>();
  for (const i of items) if (i.action === 'created') created.set(i.tableName, [...(created.get(i.tableName) ?? []), i.rowId]);
  const own = new Set(items.map((i) => `${i.tableName}:${i.rowId}`));
  for (const ref of BATCH_REFERENCES) {
    const parents = created.get(ref.parent);
    if (!parents?.length) continue;
    const idCol = (await tx.all<{ name: string }>(sql`SELECT name FROM pragma_table_info(${ref.table})`)).some((c) => c.name === 'id') ? 'id' : 'rowid';
    const rows = await tx.all<{ id: string }>(sql`
      SELECT ${sql.raw(idCol)} AS id FROM ${sql.raw(ref.table)}
      WHERE ${sql.raw(ref.column)} IN (SELECT value FROM json_each(${JSON.stringify(parents)}))`);
    const outside = rows.filter((r) => !own.has(`${ref.table}:${r.id}`));
    if (outside.length > 0) blockers.push(`${outside.length} row(s) in ${ref.table} outside this batch refer to ${ref.parent} it created (e.g. ${outside[0].id}).`);
  }
  return blockers;
}

export async function undoPersonUpdate(db: FamilyDatabase, batchId: string, actor: UndoActor): Promise<UndoSuccess | UndoBlocked> {
  let personId: string | null = null;
  const outcome = await withFamilyTransaction(db, async (tx): Promise<UndoSuccess | UndoBlocked> => {
    const batch = await loadUndoableBatch(tx, batchId);
    const items = await getBatchItems(tx, batchId);
    const blockers = await blockersOf(tx, batch, items);
    if (blockers.length > 0) return { undone: false, blockers };

    const undo = await startBatch(tx, {
      kind: 'undo', createdBy: actor.userId, tokenId: actor.tokenId, undoesBatchId: batchId, summary: `Undo of "${batch.summary}"`,
    });
    const now = new Date().toISOString();

    // 1. The state right before the undo, written first.
    const record: BatchItem[] = [];
    for (const item of items) {
      const cur = await current(tx, item.tableName, item.rowId);
      if (cur) record.push({ tableName: item.tableName, rowId: item.rowId, action: item.action === 'created' ? 'deleted' : 'updated', beforeJson: row(cur) });
    }
    const removed = items.filter((i) => i.action === 'deleted');
    for (const i of removed) record.push({ tableName: i.tableName, rowId: i.rowId, action: 'created' });
    await recordItems(tx, undo.id, record);

    // 2. Restore what the batch changed.
    let restored = 0;
    for (const item of items.filter((i) => i.action === 'updated')) {
      const spec = RESTORE_COLUMNS[item.tableName];
      if (!spec) continue;
      const before = parseBefore(item.beforeJson);
      if (item.tableName === 'persons') {
        personId = item.rowId;
        const mark = (await current(tx, 'persons', item.rowId))?.unconfirmed;
        await updateFromBefore(tx, 'persons', before, sql`id = ${item.rowId}`, spec.exclude, { version: sql`version + 1`, updated_at: sql`${now}` });
        if ('unconfirmed' in before && Boolean(mark) !== Boolean(before.unconfirmed)) await syncUnconfirmedGroups(tx, [item.rowId], Boolean(before.unconfirmed));
      } else {
        await updateFromBefore(tx, item.tableName, before, sql`id = ${item.rowId}`, spec.exclude);
      }
      restored++;
    }
    for (const item of removed) {
      await insertFromBefore(tx, item.tableName, parseBefore(item.beforeJson));
      restored++;
    }
    // 3. Remove what it created (each row is in the undo batch now).
    for (const table of DELETE_ORDER) {
      const ids = items.filter((i) => i.action === 'created' && i.tableName === table).map((i) => i.rowId);
      if (ids.length > 0) await tx.run(sql`DELETE FROM ${sql.raw(table)} WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`);
    }
    await tx.run(sql`UPDATE change_batches SET undone_at = ${now} WHERE id = ${batchId}`);
    return { undone: true, undoBatchId: undo.id, removed: { persons: 0, families: 0, childLinks: 0 }, restored };
  });
  if (outcome.undone && personId) await refreshSummary(db, personId);
  return outcome;
}
