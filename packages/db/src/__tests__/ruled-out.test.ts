import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { clearRuledOut, createFamilyDb, ensureFamilySchema, setRuledOut } from '../index';
import { runFamilySchemaDDL } from '../turso';

vi.setConfig({ testTimeout: 30_000 });

const NOW = '2026-01-01T00:00:00.000Z';
let tmpDir: string | null = null;
afterEach(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  tmpDir = null;
});

async function freshDb() {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-ruled-out-'));
  const url = `file:${path.join(tmpDir, 'family.db')}`;
  await runFamilySchemaDDL(url);
  return { db: createFamilyDb(url), url };
}

describe('people who are not ours', () => {
  it('has the same columns whether created with the database or added to an older one', async () => {
    const { db, url } = await freshDb();
    const shape = () => db.all(sql`SELECT name, type, "notnull", dflt_value FROM pragma_table_info('persons') WHERE name LIKE 'ruled_out%' ORDER BY name`);
    const created = await shape();
    expect(created).toHaveLength(2);
    await db.run(sql`ALTER TABLE persons DROP COLUMN ruled_out_at`);
    await db.run(sql`ALTER TABLE persons DROP COLUMN ruled_out_reason`);
    // A fresh connection: the schema is checked once for each database.
    vi.resetModules();
    const fresh = await import('../index');
    await fresh.ensureFamilySchema(fresh.createFamilyDb(url), url);
    expect(await shape()).toEqual(created);
  });

  it('marks unconfirmed people only, and raises their version', async () => {
    const { db, url } = await freshDb();
    await ensureFamilySchema(db, url);
    for (const [id, unconfirmed] of [['a', 0], ['b', 1], ['c', 1]] as const) {
      await db.run(sql`INSERT INTO persons (id, sex, is_living, unconfirmed, created_at, updated_at) VALUES (${id}, 'U', 0, ${unconfirmed}, ${NOW}, ${NOW})`);
    }
    expect((await setRuledOut(db, ['a', 'b', 'x'], { reason: 'Namesake', now: NOW }))).toEqual(['b']);
    const row = () => db.all(sql`SELECT ruled_out_at, ruled_out_reason, unconfirmed, version FROM persons WHERE id = 'b'`);
    expect(await row()).toEqual([{ ruled_out_at: NOW, ruled_out_reason: 'Namesake', unconfirmed: 1, version: 2 }]);
    expect(await clearRuledOut(db, ['b', 'c'], NOW)).toEqual(['b']);
    expect(await row()).toEqual([{ ruled_out_at: null, ruled_out_reason: null, unconfirmed: 1, version: 3 }]);
  });
});
