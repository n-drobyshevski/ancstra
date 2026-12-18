import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { createFamilyDb, ensureFamilySchema } from '@ancstra/db';
import { runFamilySchemaDDL } from '@ancstra/db/turso';
import { MERGE_DERIVED, MERGE_NOT_PERSON_REFERENCES, MERGE_RULES } from '@/lib/persons/merge-people';

/**
 * Fails when a table that refers to `persons` is not handled by merge_people:
 * a new foreign key, or a new column that looks like a person reference
 * (a soft reference: no FK, e.g. `factsheets.promoted_person_id` before it got one).
 */
let tmpDir: string | null = null;
afterEach(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  tmpDir = null;
});

/** References without a foreign key, handled by a rule. */
const SOFT_REFERENCES = ['pending_contributions.entity_id'];
/** Looks like a person reference by name. */
const LOOKS_LIKE_PERSON_REF = /(^|_)person_id$|^partner\d_id$|^entity_id$/;

async function schema() {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-merge-cov-'));
  const url = `file:${path.join(tmpDir, 'family.db')}`;
  await runFamilySchemaDDL(url);
  const db = createFamilyDb(url);
  await ensureFamilySchema(db, url);
  const tables = (await db.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'persons_fts%'`)).map((t) => t.name);
  const fks: string[] = [];
  const columns: string[] = [];
  for (const t of tables) {
    for (const fk of await db.all<{ from: string; table: string }>(sql`SELECT "from", "table" FROM pragma_foreign_key_list(${t})`)) {
      if (fk.table === 'persons') fks.push(`${t}.${fk.from}`);
    }
    for (const c of await db.all<{ name: string }>(sql`SELECT name FROM pragma_table_info(${t})`)) columns.push(`${t}.${c.name}`);
  }
  return { fks, columns };
}

describe('merge_people covers every reference to persons', () => {
  it('has a rule for every foreign key to persons (or marks it derived)', async () => {
    const { fks } = await schema();
    const handled = new Set<string>([...Object.keys(MERGE_RULES), ...MERGE_DERIVED]);
    const missing = fks.filter((f) => !handled.has(f));
    expect(missing, 'add these to MERGE_RULES in lib/persons/merge-people.ts and handle them in planMerge').toEqual([]);
  });

  it('has no rule for a column that is not a reference any more', async () => {
    const { fks, columns } = await schema();
    const real = new Set([...fks, ...SOFT_REFERENCES]);
    expect(Object.keys(MERGE_RULES).filter((k) => !real.has(k))).toEqual([]);
    expect(SOFT_REFERENCES.filter((c) => !columns.includes(c))).toEqual([]);
  });

  it('knows every column that looks like a person reference but has no foreign key', async () => {
    const { fks, columns } = await schema();
    const known = new Set<string>([...fks, ...SOFT_REFERENCES, ...Object.keys(MERGE_RULES), ...MERGE_DERIVED, ...MERGE_NOT_PERSON_REFERENCES]);
    const unknown = columns.filter((c) => LOOKS_LIKE_PERSON_REF.test(c.split('.')[1]) && !known.has(c));
    expect(unknown, 'a soft reference to persons: add it to MERGE_RULES (and SOFT_REFERENCES here) or to MERGE_NOT_PERSON_REFERENCES').toEqual([]);
  });
});
