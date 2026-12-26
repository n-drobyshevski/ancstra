import { sqliteTable, text, primaryKey, index } from 'drizzle-orm/sqlite-core';

export const CHANGE_BATCH_KINDS = ['gedcom_import', 'promotion', 'person_update', 'merge', 'photo_add', 'layout', 'rule_out', 'relationship', 'undo'] as const;
export type ChangeBatchKind = (typeof CHANGE_BATCH_KINDS)[number];

export const CHANGE_ITEM_ACTIONS = ['created', 'updated', 'deleted', 'unlinked'] as const;
export type ChangeItemAction = (typeof CHANGE_ITEM_ACTIONS)[number];

// ==================== CHANGE BATCHES ====================
// One row per tree-changing operation that can be taken back (GEDCOM import,
// promotion through the connector, ...). `kind: 'undo'` batches record what an
// undo removed, with `undoes_batch_id` pointing at the batch it undid.
export const changeBatches = sqliteTable('change_batches', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  kind: text('kind', { enum: CHANGE_BATCH_KINDS }).notNull(),
  createdBy: text('created_by').notNull(),
  /** MCP token that made the change; null for the UI. */
  tokenId: text('token_id'),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  undoneAt: text('undone_at'),
  summary: text('summary').notNull().default(''),
  undoesBatchId: text('undoes_batch_id'),
});

// ==================== CHANGE BATCH ITEMS ====================
// One row per table row a batch touched. `before_json` is the full row as it
// was before the batch touched it (null for rows the batch created, which had
// no earlier state); an undo batch stores here the rows it took out.
export const changeBatchItems = sqliteTable('change_batch_items', {
  batchId: text('batch_id').notNull().references(() => changeBatches.id, { onDelete: 'cascade' }),
  tableName: text('table_name').notNull(),
  rowId: text('row_id').notNull(),
  action: text('action', { enum: CHANGE_ITEM_ACTIONS }).notNull(),
  beforeJson: text('before_json'),
}, (table) => [
  primaryKey({ columns: [table.batchId, table.tableName, table.rowId] }),
  index('idx_change_items_row').on(table.tableName, table.rowId),
]);
