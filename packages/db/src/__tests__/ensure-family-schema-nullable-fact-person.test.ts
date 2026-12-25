import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { createFamilyDb, ensureFamilySchema } from '../index';
import { runFamilySchemaDDL } from '../turso';

/**
 * Family DBs provisioned before 2026-12-17 have research_facts.person_id
 * NOT NULL, so a fact about someone not yet in the tree could not be stored.
 * ensureFamilySchema rebuilds the table with the column nullable, keeping
 * rows, indexes and the foreign keys other tables hold on research_facts.
 */
const LEGACY_FACTS_DDL = `
CREATE TABLE research_facts (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
  fact_type TEXT NOT NULL,
  fact_value TEXT NOT NULL,
  fact_date_sort INTEGER,
  research_item_id TEXT REFERENCES research_items(id),
  source_citation_id TEXT REFERENCES source_citations(id),
  confidence TEXT NOT NULL DEFAULT 'medium',
  extraction_method TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`;

let tmpDir: string | null = null;
afterEach(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  tmpDir = null;
});

async function legacyFamilyDb() {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-facts-'));
  const url = `file:${path.join(tmpDir, 'family.db')}`;
  await runFamilySchemaDDL(url);
  const db = createFamilyDb(url);
  await db.run(sql`DROP TABLE research_facts`);
  await db.run(sql.raw(LEGACY_FACTS_DDL));
  await db.run(sql`CREATE INDEX idx_research_facts_person ON research_facts(person_id)`);
  return { db, url };
}

describe('ensureFamilySchema: research_facts.person_id', () => {
  it('becomes nullable on legacy DBs without losing rows or references', async () => {
    const { db, url } = await legacyFamilyDb();
    const now = '2026-12-17T00:00:00Z';
    await db.run(sql`INSERT INTO persons (id, created_at, updated_at) VALUES ('p1', ${now}, ${now})`);
    await db.run(sql`INSERT INTO research_facts (id, person_id, fact_type, fact_value, created_at, updated_at)
      VALUES ('f1', 'p1', 'name', 'Jan Nowak', ${now}, ${now})`);

    await ensureFamilySchema(db, url);

    const cols = await db.all<{ name: string; notnull: number }>(sql`PRAGMA table_info(research_facts)`);
    expect(cols.find((c) => c.name === 'person_id')?.notnull).toBe(0);
    // Columns added by later ALTERs survive the rebuild.
    expect(cols.map((c) => c.name)).toEqual(expect.arrayContaining(['factsheet_id', 'accepted', 'contested', 'provenance']));

    const rows = await db.all<{ id: string; person_id: string }>(sql`SELECT id, person_id FROM research_facts`);
    expect(rows).toEqual([{ id: 'f1', person_id: 'p1' }]);

    await db.run(sql`INSERT INTO research_facts (id, person_id, fact_type, fact_value, created_at, updated_at)
      VALUES ('f2', NULL, 'name', 'Piotr Nowak', ${now}, ${now})`);

    const indexes = await db.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='research_facts'`);
    expect(indexes.map((i) => i.name)).toContain('idx_research_facts_person');

    const leftovers = await db.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE name LIKE '%new_research_facts%' OR sql LIKE '%new_research_facts%'`);
    expect(leftovers).toEqual([]);

    const fkProblems = await db.all(sql`PRAGMA foreign_key_check`);
    expect(fkProblems).toEqual([]);
  });

  it('leaves fresh DBs alone', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-facts-'));
    const url = `file:${path.join(tmpDir, 'family.db')}`;
    await runFamilySchemaDDL(url);
    const db = createFamilyDb(url);
    await ensureFamilySchema(db, url);
    const cols = await db.all<{ name: string; notnull: number }>(sql`PRAGMA table_info(research_facts)`);
    expect(cols.find((c) => c.name === 'person_id')?.notnull).toBe(0);
  });
});
