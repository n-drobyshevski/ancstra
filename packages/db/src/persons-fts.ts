import { sql } from 'drizzle-orm';
import { NAME_CHAR_FOLD_PAIRS, sqlNameFoldExpr } from '@ancstra/shared/name-normalize';
import type { FamilyDatabase } from './index';

/**
 * Person name full-text index (FTS5).
 *
 * Shape:
 * - `persons_fts_src`: a view over person_names that applies the shared
 *   character folds (ё → е, ł → l, ...) with SQL replace(). It is the
 *   external content table of the index, so `'rebuild'` reads folded text.
 * - `persons_fts`: FTS5 table on (given_name, surname), tokenizer
 *   `unicode61 remove_diacritics 2`, which lower-cases every script and
 *   strips Latin diacritics but leaves й, ў, ї alone.
 * - Triggers on person_names keep the index in sync, indexing the same
 *   folded expressions they later use for 'delete'.
 *
 * Queries must be passed through `normalizeName` from @ancstra/shared so the
 * query side and the index side agree (see apps/web/lib/queries.ts).
 * The fts rowid is person_names.rowid, as before, so existing joins
 * (`JOIN person_names pn ON pn.rowid = persons_fts.rowid`) keep working.
 */

/**
 * Changes whenever the index definition or the fold table changes, so a DB
 * built with an older definition is rebuilt on the next ensureFamilySchema.
 */
export const PERSONS_FTS_VERSION = `2;unicode61-rd2;${NAME_CHAR_FOLD_PAIRS.map(
  ([from, to]) => `${from}>${to}`,
).join(',')}`;

export const PERSONS_FTS_META_KEY = 'persons_fts_version';

const foldGiven = (ref: string) => sqlNameFoldExpr(`${ref}.given_name`);
const foldSurname = (ref: string) => sqlNameFoldExpr(`${ref}.surname`);

/**
 * DDL that (re)creates the view, the FTS table and the triggers from
 * scratch. Every statement is idempotent (IF EXISTS / IF NOT EXISTS), so a
 * partially applied run converges on the next one.
 */
export function personsFtsDdl(): string[] {
  return [
    // Drop the triggers first so writes never hit a half-built index.
    `DROP TRIGGER IF EXISTS persons_fts_ai`,
    `DROP TRIGGER IF EXISTS persons_fts_ad`,
    `DROP TRIGGER IF EXISTS persons_fts_au`,
    `DROP TABLE IF EXISTS persons_fts`,
    `DROP VIEW IF EXISTS persons_fts_src`,
    `CREATE VIEW IF NOT EXISTS persons_fts_src AS
      SELECT pn.rowid AS name_rowid,
             ${foldGiven('pn')} AS given_name,
             ${foldSurname('pn')} AS surname
      FROM person_names pn`,
    `CREATE VIRTUAL TABLE IF NOT EXISTS persons_fts USING fts5(
      given_name, surname,
      content=persons_fts_src,
      content_rowid=name_rowid,
      tokenize="unicode61 remove_diacritics 2"
    )`,
    `CREATE TRIGGER IF NOT EXISTS persons_fts_ai AFTER INSERT ON person_names BEGIN
      INSERT INTO persons_fts(rowid, given_name, surname)
        VALUES (new.rowid, ${foldGiven('new')}, ${foldSurname('new')});
    END`,
    `CREATE TRIGGER IF NOT EXISTS persons_fts_ad AFTER DELETE ON person_names BEGIN
      INSERT INTO persons_fts(persons_fts, rowid, given_name, surname)
        VALUES ('delete', old.rowid, ${foldGiven('old')}, ${foldSurname('old')});
    END`,
    `CREATE TRIGGER IF NOT EXISTS persons_fts_au AFTER UPDATE ON person_names BEGIN
      INSERT INTO persons_fts(persons_fts, rowid, given_name, surname)
        VALUES ('delete', old.rowid, ${foldGiven('old')}, ${foldSurname('old')});
      INSERT INTO persons_fts(rowid, given_name, surname)
        VALUES (new.rowid, ${foldGiven('new')}, ${foldSurname('new')});
    END`,
  ];
}

export const PERSONS_FTS_REBUILD = `INSERT INTO persons_fts(persons_fts) VALUES('rebuild')`;

const META_DDL = `CREATE TABLE IF NOT EXISTS _ancstra_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`;

function markerSql(): string {
  // PERSONS_FTS_VERSION is a compile-time constant built from the fold table;
  // single quotes are doubled for SQL string literal safety anyway.
  const value = PERSONS_FTS_VERSION.replace(/'/g, "''");
  return `INSERT OR REPLACE INTO _ancstra_meta(key, value) VALUES ('${PERSONS_FTS_META_KEY}', '${value}')`;
}

/** All statements of a full (re)build, in order, ending with the version marker. */
export function personsFtsBuildStatements(): string[] {
  return [META_DDL, ...personsFtsDdl(), PERSONS_FTS_REBUILD, markerSql()];
}

type BatchCapable = {
  batch?: (items: readonly unknown[]) => Promise<unknown>;
};

/**
 * Create or upgrade the person name index. Runs the full rebuild only when
 * the stored version marker differs from PERSONS_FTS_VERSION (new DB, a DB
 * created with the old default-tokenizer index, or a changed fold table);
 * otherwise it is one SELECT.
 *
 * On libsql (local file and Turso) the rebuild runs as one atomic batch.
 * Other drivers (better-sqlite3 in tests) run the statements in order; each
 * is idempotent, so an interrupted run is repaired by the next call.
 */
export async function ensurePersonsFts(db: FamilyDatabase): Promise<boolean> {
  await db.run(sql.raw(META_DDL));
  const [row] = await db.all<{ value: string }>(
    sql`SELECT value FROM _ancstra_meta WHERE key = ${PERSONS_FTS_META_KEY}`,
  );
  if (row?.value === PERSONS_FTS_VERSION) return false;

  await rebuildPersonsFts(db);
  return true;
}

/**
 * Drop and recreate the index, triggers and view, repopulate the index from
 * person_names and write the version marker. Safe to call at any time.
 */
export async function rebuildPersonsFts(db: FamilyDatabase): Promise<void> {
  const statements = personsFtsBuildStatements();
  if (typeof (db as unknown as BatchCapable).batch === 'function') {
    const items = statements.map((s) => db.run(sql.raw(s)));
    await db.batch(items as unknown as Parameters<FamilyDatabase['batch']>[0]);
    return;
  }
  for (const s of statements) {
    await db.run(sql.raw(s));
  }
}
