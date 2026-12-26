import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { createFamilyDb, ensureFamilySchema, type Database } from '@ancstra/db';
import { runFamilySchemaDDL } from '@ancstra/db/turso';

/** A family database with the real schema, plus short inserts for research rows. */
export async function openTestFamilyDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-research-'));
  const url = `file:${path.join(dir, 'family.db')}`;
  await runFamilySchemaDDL(url);
  const familyDb = createFamilyDb(url);
  await ensureFamilySchema(familyDb, url);
  const db = familyDb as unknown as Database;

  let tick = 0;
  /** Later rows get later timestamps, so "newest first" is predictable. */
  const now = () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)).toISOString();

  return {
    db,
    close: () => fs.rmSync(dir, { recursive: true, force: true }),

    async person(id: string, given = id, surname = 'Testov', o: { deleted?: boolean } = {}) {
      const t = now();
      await db.run(sql`INSERT INTO persons (id, sex, is_living, created_at, updated_at, deleted_at) VALUES (${id}, 'U', 0, ${t}, ${t}, ${o.deleted ? t : null})`);
      await db.run(sql`INSERT INTO person_names (id, person_id, name_type, given_name, surname, is_primary, created_at) VALUES (${`n-${id}`}, ${id}, 'birth', ${given}, ${surname}, 1, ${t})`);
    },
    async thread(id: string, title = id) {
      const t = now();
      await db.run(sql`INSERT INTO research_threads (id, title, created_by, created_at, updated_at) VALUES (${id}, ${title}, 'u', ${t}, ${t})`);
    },
    async item(id: string, title = id, url: string | null = null) {
      const t = now();
      await db.run(sql`INSERT INTO research_items (id, title, url, discovery_method, created_by, created_at, updated_at) VALUES (${id}, ${title}, ${url}, 'paste_text', 'u', ${t}, ${t})`);
    },
    async sheet(id: string, o: { title?: string; status?: string; type?: string; thread?: string | null; notes?: string | null } = {}) {
      const t = now();
      await db.run(sql`INSERT INTO factsheets (id, title, entity_type, status, notes, created_thread_id, created_by, created_at, updated_at)
        VALUES (${id}, ${o.title ?? id}, ${o.type ?? 'person'}, ${o.status ?? 'ready'}, ${o.notes ?? null}, ${o.thread ?? null}, 'u', ${t}, ${t})`);
    },
    async fact(id: string, type: string, value: string, o: { sheet?: string | null; person?: string | null; item?: string | null; accepted?: 0 | 1 | null; confidence?: string } = {}) {
      const t = now();
      await db.run(sql`INSERT INTO research_facts (id, fact_type, fact_value, factsheet_id, person_id, research_item_id, accepted, confidence, created_at, updated_at)
        VALUES (${id}, ${type}, ${value}, ${o.sheet ?? null}, ${o.person ?? null}, ${o.item ?? null}, ${o.accepted ?? null}, ${o.confidence ?? 'medium'}, ${t}, ${t})`);
    },
    async link(from: string, to: string, type: string) {
      await db.run(sql`INSERT INTO factsheet_links (id, from_factsheet_id, to_factsheet_id, relationship_type, created_at) VALUES (${`${from}-${type}-${to}`}, ${from}, ${to}, ${type}, ${now()})`);
    },
    async hint(id: string, person: string, data: unknown, o: { status?: string; score?: number } = {}) {
      await db.run(sql`INSERT INTO match_candidates (id, person_id, source_system, external_id, external_data, match_score, match_status, created_at)
        VALUES (${id}, ${person}, 'familysearch', ${`ext-${id}`}, ${typeof data === 'string' ? data : JSON.stringify(data)}, ${o.score ?? 0.8}, ${o.status ?? 'pending'}, ${now()})`);
    },
    /** What `executeProposeRelationship` writes. `from` is the parent for parent_name. */
    async proposal(id: string, from: string, to: string, type: 'parent_name' | 'spouse_name' | 'sibling_name' = 'parent_name', o: { status?: string; thread?: string; item?: string; notes?: string } = {}) {
      await this.sheet(id, { title: `${from} <-> ${to}`, type: 'family_unit', status: o.status ?? 'draft', thread: o.thread, notes: o.notes ?? `Evidence for ${id}` });
      await this.fact(`${id}-f`, type, to, { sheet: id, person: from, item: o.item });
    },
  };
}

export type TestFamilyDb = Awaited<ReturnType<typeof openTestFamilyDb>>;
