import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { ensurePersonsFts, type Database as AppDatabase } from '@ancstra/db';
import { searchPersonsFts } from '../../lib/queries';

// End-to-end search over a real SQLite database: the persons_fts index built
// by @ancstra/db (same code path as ensureFamilySchema) and the query side in
// lib/queries.ts must agree on case and ё folding for Cyrillic names.

let raw: Database.Database;
let db: AppDatabase;

const SCHEMA = `
  CREATE TABLE persons (
    id TEXT PRIMARY KEY,
    unconfirmed INTEGER NOT NULL DEFAULT 0, living_source TEXT, ruled_out_at TEXT, ruled_out_reason TEXT,
    sex TEXT NOT NULL DEFAULT 'U',
    is_living INTEGER NOT NULL DEFAULT 0,
    deleted_at TEXT
  );
  CREATE TABLE person_names (
    id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
    given_name TEXT NOT NULL,
    surname TEXT NOT NULL,
    is_primary INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE person_summary (
    person_id TEXT PRIMARY KEY,
    birth_date TEXT,
    death_date TEXT
  );
`;

function addPerson(id: string, givenName: string, surname: string, opts: { deleted?: boolean; primary?: boolean } = {}) {
  raw.prepare(`INSERT OR IGNORE INTO persons (id, sex, is_living, deleted_at) VALUES (?, 'M', 0, ?)`)
    .run(id, opts.deleted ? '2026-01-01' : null);
  raw.prepare(`INSERT INTO person_names (id, person_id, given_name, surname, is_primary) VALUES (?, ?, ?, ?, ?)`)
    .run(`${id}-${givenName}`, id, givenName, surname, opts.primary === false ? 0 : 1);
  raw.prepare(`INSERT OR IGNORE INTO person_summary (person_id) VALUES (?)`).run(id);
}

const ids = async (q: string, limit = 50) => (await searchPersonsFts(db, q, limit)).map((p) => p.id).sort();

beforeEach(async () => {
  raw = new Database(':memory:');
  raw.exec(SCHEMA);
  // better-sqlite3 drizzle handle standing in for the libsql Database type
  db = drizzle(raw) as unknown as AppDatabase;

  addPerson('petr', 'Пётр', 'Дробышевский');
  addPerson('afanasy', 'Афанасий Петрович', 'Дробышевский');
  addPerson('aleksey', 'Алексей Афанасьевич', 'Дробышевский');
  addPerson('andrei', 'Андрей', 'Муха');
  addPerson('john', 'John', 'Smith');
  addPerson('jose', 'José', 'García');

  await ensurePersonsFts(db as never);
});

afterEach(() => {
  raw.close();
});

describe('searchPersonsFts — Cyrillic (FTS path)', () => {
  it.each(['Петр', 'петр', 'ПЁТР', 'Пётр', 'пЁтР'])('%s finds Пётр', async (q) => {
    // Prefix matching may also return Петрович; Пётр must be among the results.
    expect(await ids(q)).toContain('petr');
  });

  it('returns Пётр and nobody unrelated for «Петр»', async () => {
    const found = await ids('Петр');
    expect(found).toContain('petr');
    expect(found).not.toContain('aleksey');
    expect(found).not.toContain('andrei');
  });

  it.each(['дробышевский', 'ДРОБЫШЕВСКИЙ', 'Дробышёвский', 'дробыш'])('%s finds all three Дробышевские', async (q) => {
    expect(await ids(q)).toEqual(['afanasy', 'aleksey', 'petr']);
  });

  it('combines given name and surname terms', async () => {
    expect(await ids('петр дробышевский')).toContain('petr');
    expect(await ids('алексей дробышевский')).toEqual(['aleksey']);
  });

  it('keeps й distinct from и', async () => {
    expect(await ids('андрей')).toEqual(['andrei']);
    expect(await ids('андреи')).toEqual([]);
  });

  it('picks up names inserted after the index was built (triggers)', async () => {
    addPerson('alena', 'Алёна', 'Муха');
    expect(await ids('алена')).toEqual(['alena']);
    expect(await ids('МУХА')).toEqual(['alena', 'andrei']);
  });

  it('ignores deleted persons and non-primary names (unchanged behaviour)', async () => {
    addPerson('ghost', 'Пётр', 'Призрак', { deleted: true });
    addPerson('andrei', 'Петя', 'Муха', { primary: false });
    expect(await ids('призрак')).toEqual([]);
    expect(await ids('петя')).toEqual([]);
  });
});

describe('searchPersonsFts — Latin still works', () => {
  it('finds Latin names case-insensitively by prefix', async () => {
    expect(await ids('smith')).toEqual(['john']);
    expect(await ids('JOHN SMI')).toEqual(['john']);
  });

  it('folds Latin diacritics both ways', async () => {
    expect(await ids('jose garcia')).toEqual(['jose']);
    expect(await ids('José')).toEqual(['jose']);
  });

  it('does not break on punctuation in the query', async () => {
    expect(await ids('Smith-')).toEqual(['john']);
    expect(await ids('surname:smith')).toEqual([]);
    expect(await ids('  "(*)"  ')).toEqual([]);
  });
});

describe('searchPersonsFts — LIKE fallback (no FTS table)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    raw.exec(`
      DROP TRIGGER IF EXISTS persons_fts_ai;
      DROP TRIGGER IF EXISTS persons_fts_ad;
      DROP TRIGGER IF EXISTS persons_fts_au;
      DROP TABLE IF EXISTS persons_fts;
    `);
  });

  it.each(['Петр', 'петр', 'ПЁТР', 'Пётр'])('%s finds Пётр', async (q) => {
    expect(await ids(q)).toContain('petr');
  });

  it.each(['дробышевский', 'ДРОБЫШЕВСКИЙ', 'Дробышёвский'])('%s finds all three Дробышевские', async (q) => {
    expect(await ids(q)).toEqual(['afanasy', 'aleksey', 'petr']);
  });

  it('still finds Latin names', async () => {
    expect(await ids('smith')).toEqual(['john']);
  });
});
