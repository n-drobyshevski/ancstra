import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { createFamilyDb, ensureFamilySchema } from '../index';
import { runFamilySchemaDDL } from '../turso';

/** mcp_idempotency: new DBs get it from FAMILY_SCHEMA_DDL, older ones from ensureFamilySchema. */
// ensureFamilySchema walks the whole family schema, more than once here; on CI
// runners that has taken just over vitest's 5 s default.
vi.setConfig({ testTimeout: 30_000 });

let tmpDir: string | null = null;
afterEach(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  tmpDir = null;
});

async function freshDb() {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-idem-'));
  const url = `file:${path.join(tmpDir, 'family.db')}`;
  await runFamilySchemaDDL(url);
  return { db: createFamilyDb(url), url };
}

const info = async (db: ReturnType<typeof createFamilyDb>) =>
  db.all<{ name: string; pk: number }>(sql`SELECT name, pk FROM pragma_table_info('mcp_idempotency') ORDER BY cid`);

const EXPECTED = ['user_id', 'tool', 'key', 'request_hash', 'response_json', 'created_at'];

describe('mcp_idempotency', () => {
  it('FAMILY_SCHEMA_DDL creates it with a (user_id, tool, key) primary key', async () => {
    const { db } = await freshDb();
    const cols = await info(db);
    expect(cols.map((c) => c.name)).toEqual(EXPECTED);
    expect(cols.filter((c) => c.pk > 0).map((c) => c.name).sort()).toEqual(['key', 'tool', 'user_id']);
  });

  it('ensureFamilySchema creates it on a database that lacks it, idempotently', async () => {
    const { db, url } = await freshDb();
    await db.run(sql`DROP TABLE mcp_idempotency`);
    expect(await info(db)).toEqual([]);
    await ensureFamilySchema(db, url);
    await ensureFamilySchema(db);
    expect((await info(db)).map((c) => c.name)).toEqual(EXPECTED);
  });
});
