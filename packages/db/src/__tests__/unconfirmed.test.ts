import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import {
  createFamilyDb, ensureFamilySchema, isUnconfirmedGroupName, markNewWithoutConfirmedLink, setUnconfirmed, unlinkedUnconfirmedIds,
} from '../index';
import { runFamilySchemaDDL } from '../turso';

vi.setConfig({ testTimeout: 30_000 });

let tmpDir: string | null = null;
afterEach(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  tmpDir = null;
});

const NOW = '2026-01-01T00:00:00.000Z';
type Db = ReturnType<typeof createFamilyDb>;

async function freshDb() {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-unconfirmed-'));
  const url = `file:${path.join(tmpDir, 'family.db')}`;
  await runFamilySchemaDDL(url);
  return { db: createFamilyDb(url), url };
}

async function addPeople(db: Db, ids: string[]) {
  for (const id of ids) {
    await db.run(sql`INSERT INTO persons (id, sex, is_living, created_at, updated_at) VALUES (${id}, 'U', 0, ${NOW}, ${NOW})`);
  }
}

async function addGroup(db: Db, id: string, name: string, members: Record<string, 'include' | 'exclude'>, kind = 'manual') {
  await db.run(sql`
    INSERT INTO tree_groups (id, name, color, kind, visible, sort_order, created_by, created_at, updated_at)
    VALUES (${id}, ${name}, 'sky', ${kind}, 1, 0, 'u1', ${NOW}, ${NOW})`);
  for (const [personId, mode] of Object.entries(members)) {
    await db.run(sql`INSERT INTO tree_group_members (group_id, person_id, mode) VALUES (${id}, ${personId}, ${mode})`);
  }
}

const marked = async (db: Db) =>
  (await db.all<{ id: string }>(sql`SELECT id FROM persons WHERE unconfirmed = 1 ORDER BY id`)).map((r) => r.id);

describe('the unconfirmed column', () => {
  it('is the same whether created with the database or added to an older one', async () => {
    const { db } = await freshDb();
    const shape = () => db.all(sql`SELECT name, type, "notnull", dflt_value FROM pragma_table_info('persons') WHERE name = 'unconfirmed'`);
    const created = await shape();
    expect(created).toHaveLength(1);

    await db.run(sql`ALTER TABLE persons DROP COLUMN unconfirmed`);
    await addPeople(db, ['old']);
    await ensureFamilySchema(db);
    await ensureFamilySchema(db); // a second pass is a no-op
    expect(await shape()).toEqual(created);
    expect(await marked(db)).toEqual([]);
  });
});

describe('filling the mark from tree groups', () => {
  it('knows the names such a group has', () => {
    for (const name of ['Не подтверждено', 'НЕ ПОДТВЕРЖДЕНО', 'неподтверждённые', 'Не подтверждённые люди', 'Unconfirmed', 'Not confirmed', '? unconfirmed ?']) {
      expect(isUnconfirmedGroupName(name), name).toBe(true);
    }
    for (const name of ['Подтверждено', 'Нужно проверить', 'Confirmed', 'Northvale', 'Не подтверждено: Northvale', '']) {
      expect(isUnconfirmedGroupName(name), name).toBe(false);
    }
  });

  it('marks the members once, and leaves the group and later decisions alone', async () => {
    const { db } = await freshDb();
    await addPeople(db, ['a', 'b', 'c', 'd', 'gone']);
    await db.run(sql`UPDATE persons SET deleted_at = ${NOW} WHERE id = 'gone'`);
    await addGroup(db, 'g1', 'Не подтверждено', { a: 'include', b: 'include', c: 'exclude', gone: 'include' });
    await addGroup(db, 'g2', 'Нужно проверить', { d: 'include' });

    await ensureFamilySchema(db);
    expect(await marked(db)).toEqual(['a', 'b']);
    expect(await db.all(sql`SELECT version, updated_at FROM persons WHERE id = 'a'`)).toEqual([{ version: 1, updated_at: NOW }]);
    expect(await db.all(sql`SELECT person_id FROM tree_group_members WHERE group_id = 'g1'`)).toHaveLength(4);

    await setUnconfirmed(db, ['a'], false);
    await ensureFamilySchema(db);
    expect(await marked(db)).toEqual(['b']);
  });

  it('marks once more those who joined the group before joining it marked anyone', async () => {
    const { db } = await freshDb();
    await ensureFamilySchema(db);
    await addPeople(db, ['known', 'early', 'imported']);
    await addGroup(db, 'g1', 'Не подтверждено', { early: 'include', imported: 'include' });
    await db.run(sql`UPDATE persons SET unconfirmed = 1 WHERE id = 'early'`);
    await db.run(sql`UPDATE _ancstra_meta SET value = '1' WHERE key = 'unconfirmed_from_groups_version'`);

    await ensureFamilySchema(db);
    expect(await marked(db)).toEqual(['early', 'imported']);
    expect(await db.all(sql`SELECT value FROM _ancstra_meta WHERE key = 'unconfirmed_from_groups_version'`)).toEqual([{ value: '2' }]);
  });
});

describe('setUnconfirmed', () => {
  it('changes only people who are in the tree and not already as asked', async () => {
    const { db } = await freshDb();
    await ensureFamilySchema(db);
    await addPeople(db, ['a', 'b', 'gone']);
    await db.run(sql`UPDATE persons SET deleted_at = ${NOW} WHERE id = 'gone'`);

    expect(await setUnconfirmed(db, ['a', 'gone', 'nobody'], true, '2026-02-02T00:00:00.000Z')).toEqual(['a']);
    expect(await setUnconfirmed(db, ['a'], true)).toEqual([]);
    expect(await setUnconfirmed(db, [], true)).toEqual([]);
    expect(await db.all(sql`SELECT id, unconfirmed, version, updated_at FROM persons WHERE id IN ('a', 'b') ORDER BY id`)).toEqual([
      { id: 'a', unconfirmed: 1, version: 2, updated_at: '2026-02-02T00:00:00.000Z' },
      { id: 'b', unconfirmed: 0, version: 1, updated_at: NOW },
    ]);
  });
});

describe('a group called "Unconfirmed" follows the mark', () => {
  const inGroup = async (db: Db, id: string) =>
    (await db.all<{ id: string }>(sql`SELECT person_id AS id FROM tree_group_members WHERE group_id = ${id} AND mode = 'include' ORDER BY person_id`)).map((r) => r.id);

  it('loses who is confirmed, and gets who is marked', async () => {
    const { db } = await freshDb();
    await ensureFamilySchema(db);
    await addPeople(db, ['a', 'b', 'c']);
    await addGroup(db, 'other', 'Northvale', { a: 'include' });
    await addGroup(db, 'g1', 'Unconfirmed', { a: 'include', b: 'include' });
    await db.run(sql`UPDATE persons SET unconfirmed = 1 WHERE id IN ('a', 'b')`);

    await setUnconfirmed(db, ['a'], false);
    expect(await inGroup(db, 'g1')).toEqual(['b']);
    await setUnconfirmed(db, ['a', 'c'], true);
    expect(await inGroup(db, 'g1')).toEqual(['a', 'b', 'c']);
    expect(await inGroup(db, 'other')).toEqual(['a']);
  });

  it('puts someone in one such group only, and makes none', async () => {
    const { db } = await freshDb();
    await ensureFamilySchema(db);
    await addPeople(db, ['a', 'b']);
    await setUnconfirmed(db, ['a'], true);
    expect(await db.all(sql`SELECT * FROM tree_groups`)).toEqual([]);

    await addGroup(db, 'g1', 'Unconfirmed', {});
    await addGroup(db, 'g2', 'Не подтверждено', { b: 'include' });
    await setUnconfirmed(db, ['b'], true);
    expect([await inGroup(db, 'g1'), await inGroup(db, 'g2')]).toEqual([[], ['b']]);
  });
});

describe('markNewWithoutConfirmedLink', () => {
  const addFamily = async (db: Db, id: string, partner: string | null, children: string[]) => {
    await db.run(sql`
      INSERT INTO families (id, partner1_id, relationship_type, created_at, updated_at) VALUES (${id}, ${partner}, 'unknown', ${NOW}, ${NOW})`);
    for (const c of children) {
      await db.run(sql`INSERT INTO children (id, family_id, person_id, created_at) VALUES (${`${id}-${c}`}, ${id}, ${c}, ${NOW})`);
    }
  };

  it('marks new people who lead to nobody confirmed, without touching their version', async () => {
    const { db } = await freshDb();
    await ensureFamilySchema(db);
    await addPeople(db, ['known', 'doubtful']);
    await setUnconfirmed(db, ['doubtful'], true);
    await addPeople(db, ['son', 'grandson', 'alone', 'dad', 'kid', 'doubtful-son']);
    await addFamily(db, 'f1', 'known', ['son']);
    await addFamily(db, 'f2', 'son', ['grandson']);
    await addFamily(db, 'f3', 'dad', ['kid']);
    await addFamily(db, 'f4', 'doubtful', ['doubtful-son']);

    const added = ['son', 'grandson', 'alone', 'dad', 'kid', 'doubtful-son'];
    expect((await markNewWithoutConfirmedLink(db, added)).sort()).toEqual(['alone', 'dad', 'doubtful-son', 'kid']);
    expect(await marked(db)).toEqual(['alone', 'dad', 'doubtful', 'doubtful-son', 'kid']);
    expect(await db.all(sql`SELECT version, updated_at FROM persons WHERE id = 'alone'`)).toEqual([{ version: 1, updated_at: NOW }]);
  });

  it('leaves the first people of a tree confirmed', async () => {
    const { db } = await freshDb();
    await ensureFamilySchema(db);
    await addPeople(db, ['a', 'b']);
    expect(await markNewWithoutConfirmedLink(db, ['a', 'b'])).toEqual([]);
    expect(await marked(db)).toEqual([]);
  });
});

describe('unlinkedUnconfirmedIds', () => {
  it('reads links from the stored families and skips deleted ones', async () => {
    const { db } = await freshDb();
    await ensureFamilySchema(db);
    await addPeople(db, ['known', 'brother', 'x', 'y']);
    for (const [id, p1, deleted] of [['f1', null, null], ['f2', 'x', NOW]] as const) {
      await db.run(sql`
        INSERT INTO families (id, partner1_id, relationship_type, created_at, updated_at, deleted_at)
        VALUES (${id}, ${p1}, 'unknown', ${NOW}, ${NOW}, ${deleted})`);
    }
    for (const [family, person] of [['f1', 'known'], ['f1', 'brother'], ['f2', 'known']] as const) {
      await db.run(sql`INSERT INTO children (id, family_id, person_id, created_at) VALUES (${`${family}-${person}`}, ${family}, ${person}, ${NOW})`);
    }
    expect([...(await unlinkedUnconfirmedIds(db))]).toEqual([]);
    await setUnconfirmed(db, ['brother', 'x', 'y'], true);
    expect([...(await unlinkedUnconfirmedIds(db))].sort()).toEqual(['x', 'y']);
  });
});
