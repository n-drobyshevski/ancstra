import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createTestCentralDb, type TestCentralDb } from '@ancstra/db/test-fixtures';
import { batchCreateFacts, getFactsByPerson } from '../facts/queries';
import type { CreateFactInput } from '../facts/queries';

let db: TestCentralDb;
let sqlite: import('better-sqlite3').Database;

beforeEach(() => {
  db = createTestCentralDb();
  sqlite = db.$client;
  (sqlite as unknown as { ['exec']: (s: string) => void })['exec'](`
    CREATE TABLE research_facts (
      id TEXT PRIMARY KEY,
      person_id TEXT,
      fact_type TEXT NOT NULL,
      fact_value TEXT NOT NULL,
      fact_date_sort INTEGER,
      research_item_id TEXT,
      source_citation_id TEXT, quote TEXT,
      factsheet_id TEXT,
      accepted INTEGER,
      confidence TEXT NOT NULL DEFAULT 'medium',
      contested INTEGER NOT NULL DEFAULT 0,
      provenance TEXT NOT NULL DEFAULT 'derived',
      extraction_method TEXT NOT NULL DEFAULT 'manual',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
});

afterEach(() => sqlite.close());

function input(i: number): CreateFactInput {
  return {
    personId: 'person-1',
    factType: 'other',
    factValue: `fact ${i}`,
    provenance: 'user_inference',
  };
}

describe('batchCreateFacts', () => {
  it('returns rows in input order', async () => {
    const inputs = Array.from({ length: 40 }, (_, i) => input(i));
    const rows = await batchCreateFacts(db as any, inputs);
    expect(rows.map((r) => r.factValue)).toEqual(inputs.map((i) => i.factValue));
    expect(new Set(rows.map((r) => r.id)).size).toBe(40);
  });

  it('is all-or-nothing: a failure mid-batch leaves nothing behind', async () => {
    sqlite.exec(`
      CREATE TRIGGER boom BEFORE INSERT ON research_facts
      WHEN NEW.fact_value = 'fact 5'
      BEGIN SELECT RAISE(ABORT, 'boom'); END;
    `);
    const inputs = Array.from({ length: 10 }, (_, i) => input(i));
    await expect(batchCreateFacts(db as any, inputs)).rejects.toThrow(/boom/);
    expect(await getFactsByPerson(db as any, 'person-1')).toHaveLength(0);
    // The connection is usable afterwards (no dangling transaction).
    sqlite.exec('DROP TRIGGER boom');
    expect(await batchCreateFacts(db as any, [input(1)])).toHaveLength(1);
  });
});
