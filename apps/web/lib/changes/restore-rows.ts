/**
 * Row-level restoration from `change_batch_items.before_json`, shared by the
 * undo of `update_person` and `merge_people`. Restoring is the inverse of what
 * the batch did, never a loss: the state a row has right before it is restored
 * goes into the undo batch first (the callers do that).
 *
 * Table and column names come from the batch's own rows, so they are checked
 * against an allow-list of the tables these batches can touch and a strict
 * identifier pattern before they reach SQL text.
 */
import { sql } from 'drizzle-orm';
import type { FamilyDatabase } from '@ancstra/db';

/** Every table an update or merge batch can record, in the order rows must be inserted back (parents first). */
export const RESTORE_ORDER = [
  'persons',
  'families',
  'person_names',
  'events',
  'source_citations',
  'children',
  'relationship_justifications',
  'biographies',
  'historical_context',
  'research_item_persons',
  'research_canvas_positions',
  'match_candidates',
  'research_facts',
  'factsheets',
  'research_threads',
  'research_thread_events',
  'search_attempts',
  'pending_contributions',
  'sources',
] as const;

const IDENT = /^[a-z_][a-z0-9_]*$/;
type SqlValue = string | number | null;

export function assertRestorable(table: string): void {
  if (!(RESTORE_ORDER as readonly string[]).includes(table)) throw new Error(`Not a restorable table: ${table}`);
}

export function parseBefore(json: string | null): Record<string, SqlValue> {
  if (!json) throw new Error('A batch item has no before_json to restore from.');
  return JSON.parse(json) as Record<string, SqlValue>;
}

/** `UPDATE table SET col = value, ... WHERE <where>` for the columns of `before` minus `exclude`. */
export async function updateFromBefore(
  tx: FamilyDatabase,
  table: string,
  before: Record<string, SqlValue>,
  where: ReturnType<typeof sql>,
  exclude: readonly string[],
  extra: Record<string, ReturnType<typeof sql>> = {},
): Promise<void> {
  assertRestorable(table);
  const cols = Object.keys(before).filter((c) => IDENT.test(c) && !exclude.includes(c) && !(c in extra));
  const parts = [
    ...cols.map((c) => sql`${sql.raw(`"${c}"`)} = ${before[c]}`),
    ...Object.entries(extra).map(([c, expr]) => sql`${sql.raw(`"${c}"`)} = ${expr}`),
  ];
  if (parts.length === 0) return;
  await tx.run(sql`UPDATE ${sql.raw(`"${table}"`)} SET ${sql.join(parts, sql`, `)} WHERE ${where}`);
}

/** Insert a row back from its stored copy. */
export async function insertFromBefore(tx: FamilyDatabase, table: string, before: Record<string, SqlValue>): Promise<void> {
  assertRestorable(table);
  const cols = Object.keys(before).filter((c) => IDENT.test(c));
  await tx.run(sql`
    INSERT INTO ${sql.raw(`"${table}"`)} (${sql.raw(cols.map((c) => `"${c}"`).join(', '))})
    VALUES (${sql.join(cols.map((c) => sql`${before[c]}`), sql`, `)})
  `);
}
