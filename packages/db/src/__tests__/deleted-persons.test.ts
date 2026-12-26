import { describe, it, expect, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { sql } from 'drizzle-orm';
import * as schema from '../family-schema';
import { rebuildClosureTable } from '../closure-table';
import { rebuildAllSummaries } from '../person-summary';
import { repairAfterUnlink, unlinkDeletedPersons } from '../deleted-persons';

const NOW = '2026-01-01T00:00:00.000Z';

function createTestDb() {
  const sqlite = new Database(':memory:');
  sqlite.exec(`
    CREATE TABLE persons (id TEXT PRIMARY KEY, unconfirmed INTEGER NOT NULL DEFAULT 0, living_source TEXT, ruled_out_at TEXT, ruled_out_reason TEXT, sex TEXT NOT NULL DEFAULT 'U', is_living INTEGER NOT NULL DEFAULT 1, privacy_level TEXT NOT NULL DEFAULT 'private', notes TEXT, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE person_names (id TEXT PRIMARY KEY, person_id TEXT NOT NULL, name_type TEXT NOT NULL DEFAULT 'birth', given_name TEXT NOT NULL, surname TEXT NOT NULL, is_primary INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE families (id TEXT PRIMARY KEY, partner1_id TEXT, partner2_id TEXT, relationship_type TEXT NOT NULL DEFAULT 'unknown', validation_status TEXT NOT NULL DEFAULT 'confirmed', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE children (id TEXT PRIMARY KEY, family_id TEXT NOT NULL, person_id TEXT NOT NULL, relationship_to_parent1 TEXT NOT NULL DEFAULT 'biological', relationship_to_parent2 TEXT NOT NULL DEFAULT 'biological', validation_status TEXT NOT NULL DEFAULT 'confirmed', created_at TEXT NOT NULL, UNIQUE(family_id, person_id));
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
const markDeleted = (...ids: string[]) => {
  for (const id of ids) db.run(sql`UPDATE persons SET deleted_at = ${NOW} WHERE id = ${id}`);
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
async function cleanUp() {
  const unlinked = await unlinkDeletedPersons(db);
  await repairAfterUnlink(db, unlinked);
  return unlinked;
}

beforeEach(() => {
  db = createTestDb();
});

describe('unlinkDeletedPersons + repairAfterUnlink', () => {
  it('drops duplicate parents that were deleted and keeps the real one', async () => {
    for (const id of ['dad', 'dup1', 'dup2', 'dup3', 'son', 'grandson']) person(id);
    family('f0', 'dad', null, ['son']);
    family('f1', 'dup1', null, ['son']);
    family('f2', 'dup2', null, ['son']);
    family('f3', null, 'dup3', ['son']);
    family('f4', 'son', null, ['grandson']);
    await settle();
    expect(summary('son').parent_count).toBe(4);

    markDeleted('dup1', 'dup2', 'dup3');
    const result = await cleanUp();

    expect(result.dissolvedFamilyIds.sort()).toEqual(['f1', 'f2', 'f3']);
    expect(getFamily('f0')).toMatchObject({ partner1_id: 'dad', deleted_at: null });
    expect(kidsOf('f0')).toEqual(['son']);
    expect(summary('son').parent_count).toBe(1);
    expect(summary('dup1')).toBeUndefined();
    expect(paths()).toEqual([
      'dad>dad:0', 'dad>grandson:2', 'dad>son:1', 'grandson>grandson:0', 'son>grandson:1', 'son>son:0',
    ]);
  });

  it('keeps the family and the other parent when one partner of a couple is deleted', async () => {
    for (const id of ['dad', 'mom', 'kid']) person(id);
    family('f', 'dad', 'mom', ['kid']);
    await settle();

    markDeleted('mom');
    const result = await cleanUp();

    expect(result.dissolvedFamilyIds).toEqual([]);
    expect(getFamily('f')).toMatchObject({ partner1_id: 'dad', partner2_id: null, deleted_at: null });
    expect(summary('kid').parent_count).toBe(1);
    expect(summary('dad').spouse_count).toBe(0);
  });

  it('keeps siblings together when both parents are deleted', async () => {
    for (const id of ['dad', 'mom', 'a', 'b']) person(id);
    family('f', 'dad', 'mom', ['a', 'b']);
    await settle();

    markDeleted('dad', 'mom');
    await cleanUp();

    expect(getFamily('f').deleted_at).toBeNull();
    expect(kidsOf('f')).toEqual(['a', 'b']);
    expect(summary('a').parent_count).toBe(0);
  });

  it('cuts paths that ran through a deleted middle generation', async () => {
    for (const id of ['grandpa', 'dad', 'kid']) person(id);
    family('f1', 'grandpa', null, ['dad']);
    family('f2', 'dad', null, ['kid']);
    await settle();
    expect(paths()).toContain('grandpa>kid:2');

    markDeleted('dad');
    await cleanUp();

    expect(paths()).toEqual(['grandpa>grandpa:0', 'kid>kid:0']);
    expect(summary('grandpa').child_count).toBe(0);
  });

  it('keeps a one-partner family that carries an event or a citation', async () => {
    for (const id of ['a', 'b', 'c', 'd']) person(id);
    family('f1', 'a', 'b');
    family('f2', 'c', 'd');
    db.run(sql`INSERT INTO events (id, event_type, family_id, created_at, updated_at) VALUES ('m', 'marriage', 'f1', ${NOW}, ${NOW})`);
    db.run(sql`INSERT INTO source_citations (id, family_id) VALUES ('s', 'f2')`);
    await settle();

    markDeleted('b', 'd');
    const result = await cleanUp();

    expect(result.dissolvedFamilyIds).toEqual([]);
    expect(getFamily('f1')).toMatchObject({ partner1_id: 'a', partner2_id: null, deleted_at: null });
    expect(getFamily('f2').deleted_at).toBeNull();
  });

  it('changes nothing for people who are still in the tree, also on a second run', async () => {
    for (const id of ['dad', 'mom', 'kid', 'gone']) person(id);
    family('f', 'dad', 'mom', ['kid', 'gone']);
    family('childless', 'kid', null);
    await settle();
    markDeleted('gone');
    await cleanUp();
    const dump = () => JSON.stringify([
      db.all(sql`SELECT * FROM families ORDER BY id`), db.all(sql`SELECT * FROM children ORDER BY id`), paths(),
    ]);
    const before = dump();

    const again = await cleanUp();

    expect(again).toEqual({ childIds: [], personIds: [], dissolvedFamilyIds: [] });
    expect(dump()).toBe(before);
    expect(getFamily('childless').deleted_at).toBeNull();
    expect(kidsOf('f')).toEqual(['kid']);
  });
});
