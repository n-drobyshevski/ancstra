import { describe, it, expect, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { sql } from 'drizzle-orm';
import * as schema from '../family-schema';
import { rebuildClosureTable } from '../closure-table';
import { rebuildAllSummaries } from '../person-summary';
import { joinSplitParents, repairAfterJoin } from '../split-parents';

const NOW = '2026-01-01T00:00:00.000Z';

function createTestDb() {
  const sqlite = new Database(':memory:');
  sqlite.exec(`
    CREATE TABLE persons (id TEXT PRIMARY KEY, unconfirmed INTEGER NOT NULL DEFAULT 0, living_source TEXT, ruled_out_at TEXT, ruled_out_reason TEXT, sex TEXT NOT NULL DEFAULT 'U', is_living INTEGER NOT NULL DEFAULT 1, privacy_level TEXT NOT NULL DEFAULT 'private', notes TEXT, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE person_names (id TEXT PRIMARY KEY, person_id TEXT NOT NULL, name_type TEXT NOT NULL DEFAULT 'birth', given_name TEXT NOT NULL, surname TEXT NOT NULL, is_primary INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE families (id TEXT PRIMARY KEY, partner1_id TEXT, partner2_id TEXT, relationship_type TEXT NOT NULL DEFAULT 'unknown', validation_status TEXT NOT NULL DEFAULT 'confirmed', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE children (id TEXT PRIMARY KEY, family_id TEXT NOT NULL, person_id TEXT NOT NULL, child_order INTEGER, relationship_to_parent1 TEXT NOT NULL DEFAULT 'biological', relationship_to_parent2 TEXT NOT NULL DEFAULT 'biological', validation_status TEXT NOT NULL DEFAULT 'confirmed', created_at TEXT NOT NULL, UNIQUE(family_id, person_id));
    CREATE TABLE events (id TEXT PRIMARY KEY, event_type TEXT NOT NULL, date_original TEXT, date_sort INTEGER, date_modifier TEXT DEFAULT 'exact', date_end_sort INTEGER, place_text TEXT, person_id TEXT, family_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE source_citations (id TEXT PRIMARY KEY, person_id TEXT, family_id TEXT);
    CREATE TABLE ancestor_paths (ancestor_id TEXT NOT NULL, descendant_id TEXT NOT NULL, depth INTEGER NOT NULL, PRIMARY KEY (ancestor_id, descendant_id));
    CREATE TABLE person_summary (
      person_id TEXT PRIMARY KEY, given_name TEXT NOT NULL DEFAULT '', surname TEXT NOT NULL DEFAULT '', sex TEXT NOT NULL, is_living INTEGER NOT NULL,
      birth_date TEXT, death_date TEXT, birth_date_sort INTEGER, death_date_sort INTEGER, birth_place TEXT, death_place TEXT,
      spouse_count INTEGER NOT NULL DEFAULT 0, child_count INTEGER NOT NULL DEFAULT 0, parent_count INTEGER NOT NULL DEFAULT 0,
      has_name INTEGER NOT NULL DEFAULT 0, has_birth_event INTEGER NOT NULL DEFAULT 0, has_birth_place INTEGER NOT NULL DEFAULT 0,
      has_death_event INTEGER NOT NULL DEFAULT 0, has_source INTEGER NOT NULL DEFAULT 0, sources_count INTEGER NOT NULL DEFAULT 0,
      completeness INTEGER NOT NULL DEFAULT 0, validation TEXT NOT NULL DEFAULT 'confirmed', updated_at_sort TEXT, updated_at TEXT NOT NULL
    );
  `);
  return drizzle(sqlite, { schema }) as any;
}

let db: any;

const person = (id: string) => {
  db.run(sql`INSERT INTO persons (id, created_at, updated_at) VALUES (${id}, ${NOW}, ${NOW})`);
  db.run(sql`INSERT INTO person_names (id, person_id, given_name, surname, is_primary, created_at) VALUES (${`n-${id}`}, ${id}, ${id}, 'Test', 1, ${NOW})`);
};
const family = (id: string, p1: string | null, p2: string | null, kids: string[] = []) => {
  db.run(sql`INSERT INTO families (id, partner1_id, partner2_id, created_at, updated_at) VALUES (${id}, ${p1}, ${p2}, ${NOW}, ${NOW})`);
  for (const k of kids) {
    db.run(sql`INSERT INTO children (id, family_id, person_id, created_at) VALUES (${`${id}-${k}`}, ${id}, ${k}, ${NOW})`);
  }
};
const getFamily = (id: string) => db.all(sql`SELECT * FROM families WHERE id = ${id}`)[0];
const kidsOf = (id: string) =>
  db.all(sql`SELECT person_id FROM children WHERE family_id = ${id} ORDER BY person_id`).map((r: any) => r.person_id);
const summary = (id: string) => db.all(sql`SELECT * FROM person_summary WHERE person_id = ${id}`)[0];
const paths = () =>
  db.all(sql`SELECT ancestor_id || '>' || descendant_id || ':' || depth AS p FROM ancestor_paths ORDER BY p`).map((r: any) => r.p);

/** Derived tables as they were before the delete. */
async function settle() {
  await rebuildClosureTable(db);
  await rebuildAllSummaries(db);
}
async function join() {
  const joined = await joinSplitParents(db);
  await repairAfterJoin(db, joined);
  return joined;
}
const live = () =>
  db.all(sql`SELECT id, partner1_id AS p1, partner2_id AS p2 FROM families WHERE deleted_at IS NULL ORDER BY id`);
const parentsOf = (child: string) =>
  db.all(sql`
    SELECT f.partner1_id AS p1, f.partner2_id AS p2 FROM children c
    JOIN families f ON f.id = c.family_id AND f.deleted_at IS NULL WHERE c.person_id = ${child}
  `);

beforeEach(() => {
  db = createTestDb();
});

describe('joinSplitParents', () => {
  it('fills the free slot when a family holds only the child', async () => {
    for (const id of ['alex', 'ira', 'marina', 'lidia']) person(id);
    family('fa', 'alex', null, ['marina']);
    family('fb', null, 'ira', ['marina']);
    family('fl', null, 'lidia', ['ira']);
    await settle();
    expect(summary('marina').parent_count).toBe(2);

    const joined = await join();
    expect(joined.childIds).toEqual(['marina']);
    expect(parentsOf('marina')).toEqual([{ p1: 'alex', p2: 'ira' }]);
    expect(getFamily('fb').deleted_at).not.toBeNull();
    expect(paths()).toContain('lidia>marina:2');
    expect(summary('alex').spouse_count).toBe(1);
    expect(summary('marina').parent_count).toBe(2);
  });

  it('creates a couple family when both parents have other children', async () => {
    for (const id of ['a', 'b', 'kid', 'halfA', 'halfB']) person(id);
    family('fa', 'a', null, ['kid', 'halfA']);
    family('fb', null, 'b', ['kid', 'halfB']);
    await join();
    expect(parentsOf('kid')).toEqual([{ p1: 'a', p2: 'b' }]);
    expect(kidsOf('fa')).toEqual(['halfA']);
    expect(kidsOf('fb')).toEqual(['halfB']);
    expect(parentsOf('halfA')).toEqual([{ p1: 'a', p2: null }]);
  });

  it('moves the child into an existing couple family and drops the empty ones', async () => {
    for (const id of ['a', 'b', 'kid']) person(id);
    family('fc', 'a', 'b');
    family('fa', 'a', null, ['kid']);
    family('fb', 'b', null, ['kid']);
    await join();
    expect(kidsOf('fc')).toEqual(['kid']);
    expect(live().map((f: any) => f.id)).toEqual(['fc']);
  });

  it('puts the second parent in the free slot when both were entered in the same one', async () => {
    for (const id of ['a', 'b', 'kid', 'x', 'y']) person(id);
    family('fa', 'a', null, ['kid', 'x']);
    family('fb', 'b', null, ['kid', 'y']);
    await join();
    expect(parentsOf('kid')).toEqual([{ p1: 'a', p2: 'b' }]);
  });

  it('leaves adoptive and unconfirmed links and couples alone', async () => {
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'k1', 'k2', 'k3']) person(id);
    family('f1', 'a', null, ['k1']);
    family('f2', 'b', null, ['k1']);
    db.run(sql`UPDATE children SET relationship_to_parent1 = 'adopted' WHERE family_id = 'f2'`);
    family('f3', 'c', null, ['k2']);
    family('f4', 'd', null, ['k2']);
    db.run(sql`UPDATE children SET validation_status = 'proposed' WHERE family_id = 'f4'`);
    family('f5', 'e', 'f', ['k3']);
    family('f6', 'a', null, ['k3']);
    const joined = await join();
    expect(joined.childIds).toEqual([]);
    expect(live()).toHaveLength(6);
  });

  it('is idempotent', async () => {
    for (const id of ['a', 'b', 'kid']) person(id);
    family('fa', 'a', null, ['kid']);
    family('fb', null, 'b', ['kid']);
    await join();
    const again = await join();
    expect(again.childIds).toEqual([]);
  });
});
