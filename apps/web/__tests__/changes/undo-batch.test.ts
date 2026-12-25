import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { createFamilyDb, ensureFamilySchema } from '@ancstra/db';
import { runFamilySchemaDDL } from '@ancstra/db/turso';
import { BATCH_REFERENCES, DERIVED_REFERENCE_TABLES } from '@/lib/changes/undo-batch';

let tmpDir: string | null = null;
afterEach(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  tmpDir = null;
});

describe('BATCH_REFERENCES', () => {
  it('lists every foreign key that points at a table a batch can create rows in', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-refs-'));
    const url = `file:${path.join(tmpDir, 'family.db')}`;
    await runFamilySchemaDDL(url);
    const db = createFamilyDb(url);
    await ensureFamilySchema(db, url);

    const parents = new Set<string>(BATCH_REFERENCES.map((r) => r.parent));
    const tables = await db.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`);
    const found: string[] = [];
    for (const t of tables) {
      const fks = await db.all<{ from: string; table: string }>(sql`SELECT "from", "table" FROM pragma_foreign_key_list(${t.name})`);
      for (const fk of fks) if (parents.has(fk.table)) found.push(`${t.name}.${fk.from}->${fk.table}`);
    }
    const listed = new Set(BATCH_REFERENCES.map((r) => `${r.table}.${r.column}->${r.parent}`));
    const derived = new Set<string>([...DERIVED_REFERENCE_TABLES, 'change_batch_items']);
    const missing = found.filter((f) => !listed.has(f) && !derived.has(f.split('.')[0]));
    expect(missing, 'add these to BATCH_REFERENCES in lib/changes/undo-batch.ts').toEqual([]);
    // and nothing listed points at a column that does not exist
    const stale = [...listed].filter((l) => !found.includes(l));
    expect(stale).toEqual([]);
  });
});
