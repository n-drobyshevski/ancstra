import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { createFamilyDb, ensureFamilySchema } from '../index';
import { runFamilySchemaDDL } from '../turso';

/**
 * research_items gains excerpt_hash and locator so one URL can hold several
 * excerpts. New DBs get them from FAMILY_SCHEMA_DDL; older DBs from the
 * ALTER TABLEs in ensureFamilySchema, which keep existing rows untouched.
 */
let tmpDir: string | null = null;
afterEach(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  tmpDir = null;
});

async function freshDb() {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-excerpts-'));
  const url = `file:${path.join(tmpDir, 'family.db')}`;
  await runFamilySchemaDDL(url);
  return { db: createFamilyDb(url), url };
}

const columns = async (db: ReturnType<typeof createFamilyDb>) =>
  (await db.all<{ name: string }>(sql`SELECT name FROM pragma_table_info('research_items')`)).map((r) => r.name);
const indexes = async (db: ReturnType<typeof createFamilyDb>) =>
  (await db.all<{ name: string }>(sql`SELECT name FROM pragma_index_list('research_items')`)).map((r) => r.name);

describe('research_items excerpt_hash and locator', () => {
  it('FAMILY_SCHEMA_DDL creates the columns and the url index', async () => {
    const { db } = await freshDb();
    expect(await columns(db)).toEqual(expect.arrayContaining(['excerpt_hash', 'locator']));
    expect(await indexes(db)).toContain('idx_research_items_url');
  });

  it('ensureFamilySchema adds them to a legacy table and leaves its rows as they were', async () => {
    const { db, url } = await freshDb();
    await db.run(sql`DROP TABLE research_items`);
    await db.run(sql`CREATE TABLE research_items (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, url TEXT, snippet TEXT, full_text TEXT, notes TEXT,
      discovery_method TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'collected',
      created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    )`);
    await db.run(sql`INSERT INTO research_items (id, title, url, full_text, discovery_method, created_by, created_at, updated_at)
      VALUES ('ri-1', 'Old', 'https://example.org/a', 'Some old excerpt text', 'ai_suggestion', 'u', '2026-01-01', '2026-01-01')`);
    expect(await columns(db)).not.toContain('excerpt_hash');

    await ensureFamilySchema(db, url);
    await ensureFamilySchema(db); // a second pass is a no-op

    expect(await columns(db)).toEqual(expect.arrayContaining(['excerpt_hash', 'locator']));
    expect(await indexes(db)).toContain('idx_research_items_url');
    const [row] = await db.all<{ title: string; full_text: string; excerpt_hash: string | null; locator: string | null }>(
      sql`SELECT title, full_text, excerpt_hash, locator FROM research_items WHERE id = 'ri-1'`,
    );
    expect(row).toEqual({ title: 'Old', full_text: 'Some old excerpt text', excerpt_hash: null, locator: null });
  });
});
