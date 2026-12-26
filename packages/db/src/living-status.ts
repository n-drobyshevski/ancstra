import { existsSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { DEFAULT_LIVING_YEARS, workOutLiving, type LivingSource, type LivingTree } from '@ancstra/shared';
import { completenessScoreExpr } from './completeness-sql';
import type { FamilyDatabase } from './index';
import { getCentralDbPath } from './local-paths';

/**
 * Keeps `persons.is_living` and `persons.living_source` up to date.
 *
 * `is_living` is what every reader uses (tree, lists, exports, connector):
 * 0 is deceased, 1 is living or unknown. `living_source` says why: 'stated'
 * by a person, worked out from 'dates' or 'relatives', or 'none' (unknown).
 * NULL means nobody has worked it out yet; then `is_living = 0` was somebody's
 * choice and is kept, and `is_living = 1` is only the column's default.
 */

const LIMIT_KEY = 'living_limit_years';
const YEAR_KEY = 'living_status_year';

type LivingRow = { id: string; sex: string | null; is_living: number; living_source: LivingSource | null };

const COMPLETENESS = completenessScoreExpr('person_summary', 'person_summary');

async function readMeta(db: FamilyDatabase, key: string): Promise<string | null> {
  try {
    const [row] = await db.all<{ value: string }>(sql`SELECT value FROM _ancstra_meta WHERE key = ${key}`);
    return row?.value ?? null;
  } catch (err) {
    // Databases that ensureFamilySchema has not seen have no such table.
    if (/no such table/i.test(`${err} ${(err as Error).cause ?? ''}`)) return null;
    throw err;
  }
}

const writeMeta = (db: FamilyDatabase, key: string, value: string) =>
  db.run(sql`INSERT OR REPLACE INTO _ancstra_meta(key, value) VALUES (${key}, ${value})`);

async function readTree(db: FamilyDatabase): Promise<{ rows: LivingRow[]; tree: LivingTree }> {
  const [rows, families, childLinks, events] = await Promise.all([
    db.all<LivingRow>(sql`SELECT id, sex, is_living, living_source FROM persons WHERE deleted_at IS NULL`),
    db.all<LivingTree['families'][number]>(sql`
      SELECT id, partner1_id AS partner1Id, partner2_id AS partner2Id FROM families
      WHERE deleted_at IS NULL AND validation_status = 'confirmed'`),
    db.all<LivingTree['childLinks'][number]>(sql`
      SELECT family_id AS familyId, person_id AS personId,
             relationship_to_parent1 AS relationshipToParent1, relationship_to_parent2 AS relationshipToParent2
      FROM children WHERE validation_status = 'confirmed'`),
    db.all<LivingTree['events'][number]>(sql`
      SELECT person_id AS personId, family_id AS familyId, event_type AS eventType,
             date_sort AS dateSort, date_end_sort AS dateEndSort, date_modifier AS dateModifier
      FROM events WHERE date_sort IS NOT NULL OR event_type IN ('death', 'burial', 'cremation', 'probate')`),
  ]);
  const persons = rows.map((r) => ({
    id: r.id,
    sex: r.sex,
    stated: r.living_source === 'stated' ? Boolean(r.is_living) : null,
  }));
  return { rows, tree: { persons, families, childLinks, events } };
}

/**
 * Works the status out again for the whole tree and stores what changed:
 * a date on one person can settle it for relatives several steps away.
 * Returns how many people changed.
 */
export async function refreshLiving(db: FamilyDatabase): Promise<number> {
  const limitYears = Number(await readMeta(db, LIMIT_KEY)) || DEFAULT_LIVING_YEARS;
  const { rows, tree } = await readTree(db);
  const statuses = workOutLiving(tree, { limitYears });

  /** People who change alike, so that they take one statement. */
  const groups = new Map<string, { was: LivingRow; isLiving: number; source: LivingSource; ids: string[] }>();
  for (const row of rows) {
    let { isLiving, source } = statuses.get(row.id)!;
    // Marked as deceased before sources were stored, and nothing else shows it.
    if (row.living_source === null && !row.is_living && isLiving) { isLiving = false; source = 'stated'; }
    if (Number(isLiving) === Number(row.is_living) && source === row.living_source) continue;
    const key = `${row.is_living} ${row.living_source} ${Number(isLiving)} ${source}`;
    const group = groups.get(key);
    if (group) group.ids.push(row.id);
    else groups.set(key, { was: row, isLiving: Number(isLiving), source, ids: [row.id] });
  }

  let changed = 0;
  for (const { was, isLiving, source, ids } of groups.values()) {
    const list = sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;
    // Only where nobody wrote in between: their own refresh sees the newer state.
    await db.run(sql`
      UPDATE persons SET is_living = ${isLiving}, living_source = ${source}
      WHERE id IN ${list} AND is_living = ${was.is_living} AND living_source IS ${was.living_source}`);
    if (isLiving !== Number(was.is_living)) {
      await db.run(sql`
        UPDATE person_summary SET is_living = (SELECT p.is_living FROM persons p WHERE p.id = person_summary.person_id)
        WHERE person_id IN ${list}`);
      await db.run(sql`UPDATE person_summary SET completeness = ${COMPLETENESS} WHERE person_id IN ${list}`);
    }
    changed += ids.length;
  }
  return changed;
}

/** Stores after how many years this family counts people as deceased, and applies it. */
export async function setLivingLimit(db: FamilyDatabase, years: number): Promise<number> {
  await writeMeta(db, LIMIT_KEY, String(years));
  return refreshLiving(db);
}

/** The family's own limit; null when the central database does not know the family (yet). */
async function limitFromCentral(dbKey: string): Promise<number | null> {
  // Opening a local file that is not there would create an empty database.
  if (!process.env.CENTRAL_DATABASE_URL && !existsSync(getCentralDbPath())) return null;
  const { createCentralDb } = await import('./index');
  const [row] = await createCentralDb().all<{ years: number }>(
    sql`SELECT living_threshold_years AS years FROM family_registry WHERE db_filename = ${dbKey}`,
  );
  return row?.years ?? null;
}

/**
 * Runs when a process opens a family for the first time. Works the statuses
 * out for families from before this existed, after a change of the limit that
 * did not reach this database, and once a year, because people pass the limit
 * without anyone editing them.
 */
export async function ensureLiving(db: FamilyDatabase, dbKey?: string): Promise<number> {
  const year = String(new Date().getFullYear());
  const limit = (dbKey ? await limitFromCentral(dbKey) : null) ?? DEFAULT_LIVING_YEARS;
  if (await readMeta(db, YEAR_KEY) === year && await readMeta(db, LIMIT_KEY) === String(limit)) return 0;
  const changed = await setLivingLimit(db, limit);
  await writeMeta(db, YEAR_KEY, year);
  return changed;
}
