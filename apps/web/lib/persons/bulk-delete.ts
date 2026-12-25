import { sql } from 'drizzle-orm';
import {
  unlinkDeletedPersons,
  repairAfterUnlink,
  type Database,
  type FamilyDatabase,
  type UnlinkedRelatives,
} from '@ancstra/db';

export interface BulkDeleteResult {
  affected: number;
}

/**
 * Soft-delete the listed persons in a single statement.
 *
 * Sets `deleted_at` to now() for any matching, currently-non-deleted person.
 * Already-deleted and non-existent IDs are skipped silently.
 *
 * This function only touches the persons table. Routes should call
 * `deletePersons`, which also removes the family links.
 */
export async function bulkDeletePersons(
  db: Database,
  ids: readonly string[],
): Promise<BulkDeleteResult> {
  if (ids.length === 0) return { affected: 0 };

  const now = new Date().toISOString();
  const idList = sql.join(ids.map((id) => sql`${id}`), sql`, `);

  const result = await db.run(sql`
    UPDATE persons
    SET deleted_at = ${now}, updated_at = ${now}
    WHERE id IN (${idList})
      AND deleted_at IS NULL
  `);

  // Handle both better-sqlite3 (changes) and libsql (rowsAffected) drivers
  const affected =
    (result as unknown as Record<string, number>).changes ??
    result.rowsAffected ??
    0;

  return { affected };
}

/**
 * Delete persons the way the UI promises: the record is soft-deleted and its
 * family links, ancestor paths and summary row go with it.
 *
 * The caller (the route handler) is responsible for cache invalidation and
 * activity logging.
 */
export async function deletePersons(
  db: FamilyDatabase,
  ids: readonly string[],
): Promise<BulkDeleteResult> {
  if (ids.length === 0) return { affected: 0 };

  const { affected, unlinked } = await db.transaction(async (tx) =>
    softDeletePersonsIn(tx as unknown as FamilyDatabase, ids),
  );

  // Derived tables: rebuilt outside the transaction to keep it short.
  await repairAfterUnlink(db, unlinked);
  return { affected };
}

/**
 * The transactional half of `deletePersons`: soft-delete the persons and
 * remove the family links that pointed at them. `tx` must be a transaction
 * handle; the caller runs `repairAfterUnlink(db, unlinked)` after it commits.
 */
export async function softDeletePersonsIn(
  tx: FamilyDatabase,
  ids: readonly string[],
): Promise<{ affected: number; unlinked: UnlinkedRelatives }> {
  const result = await bulkDeletePersons(tx as unknown as Database, ids);
  return { affected: result.affected, unlinked: await unlinkDeletedPersons(tx) };
}
