import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { createFamilyDb, ensureFamilySchema } from '../index';
import { runFamilySchemaDDL } from '../turso';

/** change_batches / change_batch_items: new DBs get them from FAMILY_SCHEMA_DDL, older ones from ensureFamilySchema. */
// ensureFamilySchema walks the whole family schema; on CI runners that can
// take longer than vitest's 5 s default.
vi.setConfig({ testTimeout: 30_000 });

let tmpDir: string | null = null;
afterEach(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  tmpDir = null;
});

async function freshDb() {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-batches-'));
  const url = `file:${path.join(tmpDir, 'family.db')}`;
  await runFamilySchemaDDL(url);
  return { db: createFamilyDb(url), url };
}

const info = async (db: ReturnType<typeof createFamilyDb>, table: string) =>
  db.all<{ name: string; pk: number }>(sql`SELECT name, pk FROM pragma_table_info(${table}) ORDER BY cid`);

const BATCH_COLS = ['id', 'kind', 'created_by', 'token_id', 'created_at', 'undone_at', 'summary', 'undoes_batch_id'];
const ITEM_COLS = ['batch_id', 'table_name', 'row_id', 'action', 'before_json'];

describe('change batches schema', () => {
  it('FAMILY_SCHEMA_DDL creates both tables', async () => {
    const { db } = await freshDb();
    expect((await info(db, 'change_batches')).map((c) => c.name)).toEqual(BATCH_COLS);
    const items = await info(db, 'change_batch_items');
    expect(items.map((c) => c.name)).toEqual(ITEM_COLS);
    expect(items.filter((c) => c.pk > 0).map((c) => c.name).sort()).toEqual(['batch_id', 'row_id', 'table_name']);
  });

  it('ensureFamilySchema creates them on a database that lacks them, idempotently', async () => {
    const { db, url } = await freshDb();
    await db.run(sql`DROP TABLE change_batch_items`);
    await db.run(sql`DROP TABLE change_batches`);
    expect(await info(db, 'change_batches')).toEqual([]);
    await ensureFamilySchema(db, url);
    await ensureFamilySchema(db);
    expect((await info(db, 'change_batches')).map((c) => c.name)).toEqual(BATCH_COLS);
    expect((await info(db, 'change_batch_items')).map((c) => c.name)).toEqual(ITEM_COLS);
  });
});
