import { sql } from 'drizzle-orm';
import type { FamilyDatabase } from './index';

/**
 * Run `fn` in one atomic transaction on a family database.
 *
 * Why this is not a one-liner. Three mechanisms exist and only some of them
 * are atomic on each driver (evidence: src/__tests__/with-family-transaction.test.ts):
 *
 *  - Raw `db.run(sql`BEGIN`)` ... COMMIT/ROLLBACK is atomic ONLY on a single
 *    connection (a `file:` libsql client, better-sqlite3). Over libsql's HTTP
 *    transport (what production Turso uses) every `execute()` opens its own
 *    stream and closes it, so BEGIN is discarded at once, later statements
 *    autocommit, and ROLLBACK fails with "no transaction". Verified against
 *    a local sqld: rows written before a throw stay behind. Don't use it for
 *    libsql.
 *  - Drizzle's `db.transaction()` on the libsql driver calls
 *    `client.transaction()`, which pins one connection (`file:`) or one HTTP
 *    stream (baton) for the whole callback. It commits or rolls back for real
 *    on both. Verified against `file:` and a local sqld over HTTP.
 *  - Drizzle's `db.transaction()` on better-sqlite3 is synchronous.
 *    better-sqlite3 refuses an async callback ("Transaction function cannot
 *    return a promise") after the body has started, so everything after its
 *    first await runs outside any transaction. There, raw BEGIN/COMMIT on the
 *    one connection is the atomic choice. Only tests use better-sqlite3
 *    (production is libsql), but research tests run these code paths on it.
 *
 * So: libsql clients go through `db.transaction()`, anything else through raw
 * BEGIN/COMMIT. The helper picks by looking at the client behind the db.
 *
 * Rules for `fn`:
 *  - Use the `tx` it receives for every query. On libsql the transaction owns
 *    its own connection/stream; a query on the outer `db` runs outside it
 *    (and on a `file:` database may fail with SQLITE_BUSY).
 *  - Don't run network calls, cache revalidation or logging that must survive
 *    a rollback inside it. Do those after it resolves.
 *  - Calling it with a `tx` nests as a savepoint on libsql; it is not
 *    supported on the raw BEGIN path (a second BEGIN throws).
 *
 * `tx` is typed as FamilyDatabase so existing query helpers accept it; at
 * runtime it is a Drizzle transaction object with the same query API.
 */
export async function withFamilyTransaction<T>(
  db: FamilyDatabase,
  fn: (tx: FamilyDatabase) => Promise<T>,
): Promise<T> {
  if (!usesRawBegin(db)) {
    return db.transaction((tx) => fn(tx as unknown as FamilyDatabase));
  }
  await db.run(sql`BEGIN`);
  let result: T;
  try {
    result = await fn(db);
  } catch (err) {
    await db.run(sql`ROLLBACK`);
    throw err;
  }
  await db.run(sql`COMMIT`);
  return result;
}

/**
 * True for a non-libsql driver (better-sqlite3). A libsql client has
 * `execute`; a Drizzle transaction object has no `$client` and nests via
 * savepoints, so it counts as libsql.
 */
function usesRawBegin(db: FamilyDatabase): boolean {
  const client = (db as unknown as { $client?: { execute?: unknown } }).$client;
  return client !== undefined && typeof client.execute !== 'function';
}
