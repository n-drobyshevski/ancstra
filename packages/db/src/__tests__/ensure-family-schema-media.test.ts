import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { createFamilyDb, ensureFamilySchema } from '../index';
import { runFamilySchemaDDL } from '../turso';

/** Photo tables: new DBs get them from FAMILY_SCHEMA_DDL, older ones from ensureFamilySchema. */
vi.setConfig({ testTimeout: 30_000 });

let tmpDir: string | null = null;
afterEach(() => {
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  tmpDir = null;
});

const TABLES = ['media', 'media_files', 'media_persons'];
type Db = ReturnType<typeof createFamilyDb>;

async function freshDb() {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-media-'));
  const url = `file:${path.join(tmpDir, 'family.db')}`;
  await runFamilySchemaDDL(url);
  return { db: createFamilyDb(url), url };
}

/** Columns and indexes of the three tables, as SQLite sees them. */
async function shape(db: Db) {
  const out: Record<string, unknown> = {};
  for (const t of TABLES) {
    out[t] = {
      columns: await db.all(sql`SELECT name, type, "notnull", dflt_value, pk FROM pragma_table_info(${t}) ORDER BY cid`),
      foreignKeys: await db.all(sql`SELECT "table", "from", "to", on_delete FROM pragma_foreign_key_list(${t}) ORDER BY "from"`),
      indexes: await db.all(sql`SELECT name, "unique", partial FROM pragma_index_list(${t}) ORDER BY name`),
    };
  }
  return out;
}

describe('media tables', () => {
  it('are the same whether created with the database or added to an older one', async () => {
    const { db, url } = await freshDb();
    const created = await shape(db);
    expect((created.media as { columns: unknown[] }).columns).toHaveLength(10);

    for (const t of [...TABLES].reverse()) await db.run(sql.raw(`DROP TABLE ${t}`));
    await ensureFamilySchema(db, url);
    await ensureFamilySchema(db);
    expect(await shape(db)).toEqual(created);
  });

  it('allow one portrait per person', async () => {
    const { db } = await freshDb();
    const now = '2026-01-01T00:00:00.000Z';
    await db.run(sql`INSERT INTO persons (id, sex, is_living, created_at, updated_at) VALUES ('p1', 'U', 0, ${now}, ${now})`);
    for (const id of ['m1', 'm2', 'm3']) {
      await db.run(sql`INSERT INTO media (id, file_name, mime_type, file_size, width, height, created_by, created_at, updated_at) VALUES (${id}, 'a.jpg', 'image/webp', 1, 1, 1, 'u1', ${now}, ${now})`);
    }
    await db.run(sql`INSERT INTO media_persons (media_id, person_id, is_portrait) VALUES ('m1', 'p1', 1)`);
    await db.run(sql`INSERT INTO media_persons (media_id, person_id) VALUES ('m2', 'p1')`);
    await expect(db.run(sql`INSERT INTO media_persons (media_id, person_id, is_portrait) VALUES ('m3', 'p1', 1)`)).rejects.toThrow();
  });
});
