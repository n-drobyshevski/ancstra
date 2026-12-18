import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { createFamilyDb, ensureFamilySchema } from '../index';
import { runFamilySchemaDDL } from '../turso';

/** tree_groups / tree_group_members: new DBs get them from FAMILY_SCHEMA_DDL, older ones from ensureFamilySchema. */
vi.setConfig({ testTimeout: 30_000 });

let tmpDir: string | null = null;
afterEach(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  tmpDir = null;
});

async function freshDb() {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-groups-'));
  const url = `file:${path.join(tmpDir, 'family.db')}`;
  await runFamilySchemaDDL(url);
  return { db: createFamilyDb(url), url };
}
type Db = ReturnType<typeof createFamilyDb>;
const cols = async (db: Db, table: string) =>
  (await db.all<{ name: string }>(sql`SELECT name FROM pragma_table_info(${table}) ORDER BY cid`)).map((c) => c.name);

const GROUP_COLS = ['id', 'name', 'color', 'kind', 'place_query', 'visible', 'sort_order', 'created_by', 'created_at', 'updated_at'];
const MEMBER_COLS = ['group_id', 'person_id', 'mode'];

describe('tree_groups', () => {
  it('FAMILY_SCHEMA_DDL creates both tables', async () => {
    const { db } = await freshDb();
    expect(await cols(db, 'tree_groups')).toEqual(GROUP_COLS);
    expect(await cols(db, 'tree_group_members')).toEqual(MEMBER_COLS);
  });

  it('ensureFamilySchema creates them on a database that lacks them, idempotently', async () => {
    const { db, url } = await freshDb();
    await db.run(sql`DROP TABLE tree_group_members`);
    await db.run(sql`DROP TABLE tree_groups`);
    expect(await cols(db, 'tree_groups')).toEqual([]);
    await ensureFamilySchema(db, url);
    await ensureFamilySchema(db);
    expect(await cols(db, 'tree_groups')).toEqual(GROUP_COLS);
    expect(await cols(db, 'tree_group_members')).toEqual(MEMBER_COLS);
  });

  it('applies defaults, the PK and the kind check', async () => {
    const { db, url } = await freshDb();
    await db.run(sql`DROP TABLE tree_group_members`);
    await db.run(sql`DROP TABLE tree_groups`);
    await ensureFamilySchema(db, url);
    const now = '2026-01-01T00:00:00.000Z';
    await db.run(sql`INSERT INTO persons (id, sex, is_living, created_at, updated_at) VALUES ('p1', 'U', 0, ${now}, ${now})`);
    await db.run(sql`INSERT INTO tree_groups (id, name, created_by, created_at, updated_at) VALUES ('g1', 'Eastside', 'u1', ${now}, ${now})`);
    const [g] = await db.all<{ color: string; kind: string; visible: number; sort_order: number }>(sql`SELECT * FROM tree_groups WHERE id = 'g1'`);
    expect(g).toMatchObject({ color: 'sky', kind: 'manual', visible: 1, sort_order: 0 });
    await db.run(sql`INSERT INTO tree_group_members (group_id, person_id) VALUES ('g1', 'p1')`);
    await expect(db.run(sql`INSERT INTO tree_group_members (group_id, person_id) VALUES ('g1', 'p1')`)).rejects.toThrow();
    await expect(db.run(sql`INSERT INTO tree_groups (id, name, kind, created_by, created_at, updated_at) VALUES ('g2', 'x', 'bogus', 'u', ${now}, ${now})`)).rejects.toThrow();
  });
});
