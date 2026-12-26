import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { createFamilyDb, ensureFamilySchema } from '../index';
import { runFamilySchemaDDL } from '../turso';

/** place_locations, map_areas and surname_spellings: new DBs get them from FAMILY_SCHEMA_DDL, older ones from ensureFamilySchema. */
vi.setConfig({ testTimeout: 30_000 });

let tmpDir: string | null = null;
afterEach(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  tmpDir = null;
});

async function freshDb() {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-places-'));
  const url = `file:${path.join(tmpDir, 'family.db')}`;
  await runFamilySchemaDDL(url);
  return { db: createFamilyDb(url), url };
}
type Db = ReturnType<typeof createFamilyDb>;
const cols = async (db: Db) =>
  (await db.all<{ name: string }>(sql`SELECT name FROM pragma_table_info('place_locations') ORDER BY cid`)).map((c) => c.name);

const COLS = ['place_key', 'place_text', 'latitude', 'longitude', 'source', 'matched_name', 'external_id', 'created_by', 'updated_at'];

describe('place_locations', () => {
  it('FAMILY_SCHEMA_DDL creates the table', async () => {
    const { db } = await freshDb();
    expect(await cols(db)).toEqual(COLS);
  });

  it('ensureFamilySchema creates it on a database that lacks it, with the same rules', async () => {
    const { db, url } = await freshDb();
    await db.run(sql`DROP TABLE place_locations`);
    await ensureFamilySchema(db, url);
    await ensureFamilySchema(db);
    expect(await cols(db)).toEqual(COLS);

    const add = (key: string, lat: number, source: string) =>
      db.run(sql`INSERT INTO place_locations (place_key, place_text, latitude, longitude, source, created_by, updated_at)
        VALUES (${key}, ${key}, ${lat}, 27.5, ${source}, 'u1', '2026-01-01')`);
    await add('northvale', 53.9, 'manual');
    await expect(add('northvale', 53.9, 'manual')).rejects.toThrow();
    await expect(add('too far north', 91, 'manual')).rejects.toThrow();
    await expect(add('unknown source', 53.9, 'bogus')).rejects.toThrow();
  });
});

describe('map_areas', () => {
  const areaCols = async (db: Db) =>
    (await db.all<{ name: string }>(sql`SELECT name FROM pragma_table_info('map_areas') ORDER BY cid`)).map((c) => c.name);
  const COLUMNS = ['id', 'name', 'color', 'corners', 'place_key', 'created_by', 'updated_at'];

  it('exists in new databases and is added to older ones, with one area for each place', async () => {
    const { db, url } = await freshDb();
    expect(await areaCols(db)).toEqual(COLUMNS);
    await db.run(sql`DROP TABLE map_areas`);
    await ensureFamilySchema(db, url);
    await ensureFamilySchema(db);
    expect(await areaCols(db)).toEqual(COLUMNS);

    const add = (id: string, place: string | null) =>
      db.run(sql`INSERT INTO map_areas (id, name, color, corners, place_key, created_by, updated_at)
        VALUES (${id}, ${id}, 'moss', '[]', ${place}, 'u1', '2026-01-01')`);
    await add('a', 'northvale district');
    await add('b', null);
    await add('c', null);
    await expect(add('d', 'northvale district')).rejects.toThrow();
  });
});

describe('surname_spellings', () => {
  it('exists in new databases and is added to older ones, with one set for each spelling', async () => {
    const { db, url } = await freshDb();
    const add = (key: string, set: string) =>
      db.run(sql`INSERT INTO surname_spellings (surname_key, set_id, created_by, updated_at) VALUES (${key}, ${set}, 'u1', '2026-01-01')`);
    await add('northman', 's1');
    await db.run(sql`DROP TABLE surname_spellings`);
    await ensureFamilySchema(db, url);
    await ensureFamilySchema(db);
    await add('northman', 's1');
    await add('nordman', 's1');
    await expect(add('nordman', 's2')).rejects.toThrow();
  });
});
