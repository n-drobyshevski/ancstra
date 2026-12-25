/**
 * Change batches: a record of what one tree-changing operation did, so that
 * it can be taken back (`undo_batch`). Every function takes the transaction
 * handle of the operation itself (`withFamilyTransaction`), so the batch and
 * the changes commit or roll back together.
 *
 * Granularity: one item per table row (`persons`, `person_names`, `families`,
 * `children`, `events`, ...), not per operation, because undo has to tell the
 * rows a batch made from rows added later.
 */
import { sql } from 'drizzle-orm';
import type { FamilyDatabase } from './index';
import type { ChangeBatchKind, ChangeItemAction } from './change-batches-schema';

export interface BatchItem {
  tableName: string;
  rowId: string;
  action: ChangeItemAction;
  /** Full prior row as JSON; omitted for rows the batch created. */
  beforeJson?: string | null;
}

export interface StartedBatch {
  id: string;
  createdAt: string;
}

/** Items per statement: one JSON parameter, so the size is bounded by the text, not by SQLite's variable limit. */
const ITEM_CHUNK = 2000;

export async function startBatch(
  tx: FamilyDatabase,
  opts: {
    kind: ChangeBatchKind;
    createdBy: string;
    tokenId?: string | null;
    summary?: string;
    undoesBatchId?: string | null;
    /** Use the same timestamp as the rows the batch writes, so "modified later" is a plain comparison. */
    createdAt?: string;
  },
): Promise<StartedBatch> {
  const id = crypto.randomUUID();
  const createdAt = opts.createdAt ?? new Date().toISOString();
  await tx.run(sql`
    INSERT INTO change_batches (id, kind, created_by, token_id, created_at, summary, undoes_batch_id)
    VALUES (${id}, ${opts.kind}, ${opts.createdBy}, ${opts.tokenId ?? null}, ${createdAt}, ${opts.summary ?? ''}, ${opts.undoesBatchId ?? null})
  `);
  return { id, createdAt };
}

export async function recordItems(tx: FamilyDatabase, batchId: string, items: readonly BatchItem[]): Promise<void> {
  for (let i = 0; i < items.length; i += ITEM_CHUNK) {
    const chunk = items.slice(i, i + ITEM_CHUNK).map((it) => [it.tableName, it.rowId, it.action, it.beforeJson ?? null]);
    await tx.run(sql`
      INSERT INTO change_batch_items (batch_id, table_name, row_id, action, before_json)
      SELECT ${batchId}, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]')
      FROM json_each(${JSON.stringify(chunk)})
    `);
  }
}

/** Shorthand: every id of one table, all with the same action. */
export function createdItems(tableName: string, ids: readonly string[]): BatchItem[] {
  return ids.map((rowId) => ({ tableName, rowId, action: 'created' as const }));
}

export interface StoredBatch {
  id: string;
  kind: ChangeBatchKind;
  createdBy: string;
  tokenId: string | null;
  createdAt: string;
  undoneAt: string | null;
  summary: string;
  undoesBatchId: string | null;
}

export async function getBatch(db: FamilyDatabase, batchId: string): Promise<StoredBatch | null> {
  const rows = await db.all<StoredBatch>(sql`
    SELECT id, kind, created_by AS createdBy, token_id AS tokenId, created_at AS createdAt,
           undone_at AS undoneAt, summary, undoes_batch_id AS undoesBatchId
    FROM change_batches WHERE id = ${batchId}
  `);
  return rows[0] ?? null;
}

export interface StoredItem {
  tableName: string;
  rowId: string;
  action: ChangeItemAction;
  beforeJson: string | null;
}

export async function getBatchItems(db: FamilyDatabase, batchId: string, tableName?: string): Promise<StoredItem[]> {
  return db.all<StoredItem>(sql`
    SELECT table_name AS tableName, row_id AS rowId, action, before_json AS beforeJson
    FROM change_batch_items
    WHERE batch_id = ${batchId} ${tableName ? sql`AND table_name = ${tableName}` : sql``}
  `);
}

/** The rows of `table` with these ids, as plain objects (column names as stored). `table` is a fixed table name, never user input. */
export async function readRows(db: FamilyDatabase, table: string, ids: readonly string[], idColumn = 'id'): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  for (let i = 0; i < ids.length; i += ITEM_CHUNK) {
    const chunk = JSON.stringify(ids.slice(i, i + ITEM_CHUNK));
    out.push(...(await db.all<Record<string, unknown>>(
      sql`SELECT * FROM ${sql.raw(`"${table}"`)} WHERE ${sql.raw(`"${idColumn}"`)} IN (SELECT value FROM json_each(${chunk}))`,
    )));
  }
  return out;
}
