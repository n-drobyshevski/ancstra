import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { createFamilyDb, ensureFamilySchema } from '../index';
import { runFamilySchemaDDL } from '../turso';

/**
 * Evidence columns: research_facts.quote, research_items.source_kind and
 * derived_from_item_id, and the thread_candidates table. New DBs get them
 * from FAMILY_SCHEMA_DDL; older DBs from ensureFamilySchema, which never
 * rewrites existing rows.
 */
// ensureFamilySchema walks the whole family schema, more than once here; on CI
// runners that has taken just over vitest's 5 s default.
vi.setConfig({ testTimeout: 30_000 });

let tmpDir: string | null = null;
afterEach(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  tmpDir = null;
});

type Db = ReturnType<typeof createFamilyDb>;

async function freshDb() {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-evidence-'));
  const url = `file:${path.join(tmpDir, 'family.db')}`;
  await runFamilySchemaDDL(url);
  return { db: createFamilyDb(url), url };
}

const columns = async (db: Db, table: string) =>
  (await db.all<{ name: string }>(sql.raw(`SELECT name FROM pragma_table_info('${table}')`))).map((r) => r.name);

const CANDIDATE_COLUMNS = ['id', 'thread_id', 'factsheet_id', 'role', 'status', 'reason', 'created_at', 'updated_at'];

describe('evidence columns', () => {
  it('FAMILY_SCHEMA_DDL creates them', async () => {
    const { db } = await freshDb();
    expect(await columns(db, 'research_facts')).toContain('quote');
    expect(await columns(db, 'research_items')).toEqual(expect.arrayContaining(['source_kind', 'derived_from_item_id']));
    expect(await columns(db, 'thread_candidates')).toEqual(CANDIDATE_COLUMNS);
  });

  it('ensureFamilySchema adds them to a database that lacks them and keeps its rows', async () => {
    const { db, url } = await freshDb();
    await ensureFamilySchema(db, url);
    await db.run(sql`DROP TABLE thread_candidates`);
    await db.run(sql`ALTER TABLE research_facts DROP COLUMN quote`);
    await db.run(sql`ALTER TABLE research_items DROP COLUMN source_kind`);
    await db.run(sql`ALTER TABLE research_items DROP COLUMN derived_from_item_id`);
    await db.run(sql`INSERT INTO research_items (id, title, full_text, discovery_method, created_by, created_at, updated_at)
      VALUES ('ri-1', 'Old', 'Some old excerpt', 'ai_suggestion', 'u', '2026-01-01', '2026-01-01')`);
    await db.run(sql`INSERT INTO research_facts (id, fact_type, fact_value, research_item_id, created_at, updated_at)
      VALUES ('rf-1', 'birth_date', '1850', 'ri-1', '2026-01-01', '2026-01-01')`);

    await ensureFamilySchema(db, url);
    await ensureFamilySchema(db); // a second pass is a no-op

    expect(await columns(db, 'research_facts')).toContain('quote');
    expect(await columns(db, 'research_items')).toEqual(expect.arrayContaining(['source_kind', 'derived_from_item_id']));
    expect(await columns(db, 'thread_candidates')).toEqual(CANDIDATE_COLUMNS);
    const [item] = await db.all<Record<string, unknown>>(sql`SELECT title, full_text, source_kind, derived_from_item_id FROM research_items WHERE id = 'ri-1'`);
    expect(item).toEqual({ title: 'Old', full_text: 'Some old excerpt', source_kind: null, derived_from_item_id: null });
    const [fact] = await db.all<Record<string, unknown>>(sql`SELECT fact_value, confidence, quote FROM research_facts WHERE id = 'rf-1'`);
    expect(fact).toEqual({ fact_value: '1850', confidence: 'medium', quote: null });
  });

  it('thread_candidates is unique per (thread, factsheet, role)', async () => {
    const { db, url } = await freshDb();
    await ensureFamilySchema(db, url);
    const ins = (id: string) => db.run(sql`INSERT INTO thread_candidates (id, thread_id, factsheet_id, role, status, created_at, updated_at)
      VALUES (${id}, 't1', 'f1', 'parent', 'open', '2026-01-01', '2026-01-01')`);
    await db.run(sql`PRAGMA foreign_keys = OFF`);
    await ins('c1');
    await expect(ins('c2')).rejects.toThrow();
  });
});
