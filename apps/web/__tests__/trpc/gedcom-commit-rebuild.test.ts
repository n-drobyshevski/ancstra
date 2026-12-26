import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { createFamilyDb } from '@ancstra/db';

const { holder } = vi.hoisted(() => ({ holder: { db: undefined as unknown } }));
import { appRouter } from '@/server/api/routers/_app';
import { createCallerFactory } from '@/server/api/trpc';
import type { BaseContext } from '@/server/api/init';

vi.mock('@/auth', () => ({ auth: vi.fn(async () => null) }));
vi.mock('@ancstra/db', async (importOriginal) => {
  const original = await importOriginal<typeof import('@ancstra/db')>();
  return {
    ...original,
    createCentralDb: vi.fn(() => ({} as never)),
    createFamilyDb: vi.fn((...args: Parameters<typeof original.createFamilyDb>) =>
      holder.db ?? original.createFamilyDb(...args)),
    ensureFamilySchema: vi.fn(async () => undefined),
  };
});
vi.mock('next/cache', () => ({ revalidateTag: vi.fn() }));
vi.mock('@ancstra/auth', async (importOriginal) => {
  const original = await importOriginal<typeof import('@ancstra/auth')>();
  return { ...original, logActivity: vi.fn(async () => undefined) };
});

const createCaller = createCallerFactory(appRouter);

const GED = [
  '0 HEAD',
  '1 CHAR UTF-8',
  '0 @I1@ INDI',
  '1 NAME Anna /Test/',
  '1 SEX F',
  '1 BIRT',
  '2 DATE 1900',
  '0 @I2@ INDI',
  '1 NAME Boris /Test/',
  '1 SEX M',
  '1 BIRT',
  '2 DATE 1925',
  '0 @F1@ FAM',
  '1 WIFE @I1@',
  '1 CHIL @I2@',
  '0 TRLR',
  '',
].join('\n');

const SCHEMA_SQL = `
    CREATE TABLE IF NOT EXISTS persons (id TEXT PRIMARY KEY, unconfirmed INTEGER NOT NULL DEFAULT 0, living_source TEXT, ruled_out_at TEXT, ruled_out_reason TEXT, sex TEXT NOT NULL DEFAULT 'U', is_living INTEGER NOT NULL DEFAULT 1, privacy_level TEXT NOT NULL DEFAULT 'private', notes TEXT, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS person_names (id TEXT PRIMARY KEY, person_id TEXT NOT NULL, name_type TEXT NOT NULL DEFAULT 'birth', prefix TEXT, given_name TEXT NOT NULL, surname TEXT NOT NULL, suffix TEXT, nickname TEXT, is_primary INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS families (id TEXT PRIMARY KEY, partner1_id TEXT, partner2_id TEXT, relationship_type TEXT NOT NULL DEFAULT 'unknown', validation_status TEXT NOT NULL DEFAULT 'confirmed', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS children (id TEXT PRIMARY KEY, family_id TEXT NOT NULL, person_id TEXT NOT NULL, child_order INTEGER, relationship_to_parent1 TEXT NOT NULL DEFAULT 'biological', relationship_to_parent2 TEXT NOT NULL DEFAULT 'biological', validation_status TEXT NOT NULL DEFAULT 'confirmed', created_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, event_type TEXT NOT NULL, date_original TEXT, date_sort INTEGER, date_modifier TEXT DEFAULT 'exact', date_end_sort INTEGER, place_text TEXT, description TEXT, person_id TEXT, family_id TEXT, source_factsheet_id TEXT, contested INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS change_batches (id TEXT PRIMARY KEY, kind TEXT NOT NULL, created_by TEXT NOT NULL, token_id TEXT, created_at TEXT NOT NULL, undone_at TEXT, summary TEXT NOT NULL DEFAULT '', undoes_batch_id TEXT);
    CREATE TABLE IF NOT EXISTS change_batch_items (batch_id TEXT NOT NULL, table_name TEXT NOT NULL, row_id TEXT NOT NULL, action TEXT NOT NULL, before_json TEXT, PRIMARY KEY (batch_id, table_name, row_id));
    CREATE TABLE IF NOT EXISTS sources (id TEXT PRIMARY KEY, title TEXT NOT NULL, author TEXT, publisher TEXT, publication_date TEXT, repository_name TEXT, repository_url TEXT, source_type TEXT, notes TEXT, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS source_citations (id TEXT PRIMARY KEY, source_id TEXT NOT NULL, citation_detail TEXT, citation_text TEXT, confidence TEXT NOT NULL DEFAULT 'medium', person_id TEXT, event_id TEXT, family_id TEXT, person_name_id TEXT, created_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS person_summary (
      person_id TEXT PRIMARY KEY,
      given_name TEXT NOT NULL DEFAULT '', surname TEXT NOT NULL DEFAULT '',
      sex TEXT NOT NULL, is_living INTEGER NOT NULL,
      birth_date TEXT, death_date TEXT,
      birth_date_sort INTEGER, death_date_sort INTEGER,
      birth_place TEXT, death_place TEXT,
      spouse_count INTEGER NOT NULL DEFAULT 0,
      child_count INTEGER NOT NULL DEFAULT 0,
      parent_count INTEGER NOT NULL DEFAULT 0,
      has_name INTEGER NOT NULL DEFAULT 0,
      has_birth_event INTEGER NOT NULL DEFAULT 0,
      has_birth_place INTEGER NOT NULL DEFAULT 0,
      has_death_event INTEGER NOT NULL DEFAULT 0,
      has_source INTEGER NOT NULL DEFAULT 0,
      sources_count INTEGER NOT NULL DEFAULT 0,
      completeness INTEGER NOT NULL DEFAULT 0,
      validation TEXT NOT NULL DEFAULT 'confirmed',
      updated_at_sort TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS factsheets (id TEXT PRIMARY KEY, title TEXT NOT NULL, entity_type TEXT NOT NULL DEFAULT 'person', status TEXT NOT NULL DEFAULT 'draft', notes TEXT, promoted_person_id TEXT, promoted_at TEXT, cluster_promotion_id TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS research_facts (id TEXT PRIMARY KEY, person_id TEXT NOT NULL, fact_type TEXT NOT NULL, fact_value TEXT NOT NULL, fact_date_sort INTEGER, research_item_id TEXT, source_citation_id TEXT, confidence TEXT NOT NULL DEFAULT 'medium', extraction_method TEXT NOT NULL DEFAULT 'manual', factsheet_id TEXT, accepted INTEGER, contested INTEGER NOT NULL DEFAULT 0, provenance TEXT NOT NULL DEFAULT 'derived', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ancestor_paths (ancestor_id TEXT NOT NULL, descendant_id TEXT NOT NULL, depth INTEGER NOT NULL, PRIMARY KEY (ancestor_id, descendant_id));
`;

let dir: string;
let familyDb: ReturnType<typeof createFamilyDb>;

function ctx(): BaseContext {
  return {
    session: { user: { id: 'u1' } } as never,
    userId: 'u1',
    familyId: 'f1',
    role: 'owner',
    actualRole: 'owner',
    dbFilename: 'fake.db',
    familyDb: familyDb as never,
    centralDb: {
      select: () => ({ from: () => ({ where: () => ({ get: async () => undefined }) }) }),
    } as never,
  };
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gedcom-rebuild-'));
  holder.db = undefined;
  familyDb = createFamilyDb(`file:${path.join(dir, 'family.db')}`);
  holder.db = familyDb;
  for (const stmt of SCHEMA_SQL.split(';').map((x) => x.trim()).filter(Boolean)) {
    await familyDb.run(sql.raw(stmt));
  }
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('gedcom.commitImport derived tables', () => {
  it('fills person_summary and ancestor_paths without a manual rebuild', async () => {
    const caller = createCaller(ctx());
    const result = await caller.gedcom.commitImport({
      gedcomBase64: Buffer.from(GED, 'utf8').toString('base64'),
    });
    expect(result.imported.persons).toBe(2);
    expect(result.rebuilt).toBe(true);

    const persons = await familyDb.all<{ id: string }>(sql`SELECT id FROM persons`);
    const summaries = await familyDb.all<{ person_id: string }>(sql`SELECT person_id FROM person_summary`);
    expect(summaries.map((r) => r.person_id).sort()).toEqual(persons.map((r) => r.id).sort());

    const pairs = await familyDb.all<{ ancestor_id: string; descendant_id: string; depth: number }>(
      sql`SELECT ancestor_id, descendant_id, depth FROM ancestor_paths WHERE depth = 1`,
    );
    expect(pairs).toHaveLength(1);
  });

  it('still reports the import as committed when the rebuild fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const caller = createCaller(ctx());
    await familyDb.run(sql`DROP TABLE ancestor_paths`);
    const result = await caller.gedcom.commitImport({
      gedcomBase64: Buffer.from(GED, 'utf8').toString('base64'),
    });
    expect(result.imported.persons).toBe(2);
    expect(result.rebuilt).toBe(false);
    const rows = await familyDb.all<{ id: string }>(sql`SELECT id FROM persons`);
    expect(rows).toHaveLength(2);
  });
});
