import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { drizzle as drizzleBetter } from 'drizzle-orm/better-sqlite3';
import { drizzle as drizzleLibsql } from 'drizzle-orm/libsql';
import { createClient } from '@libsql/client';
import { sql } from 'drizzle-orm';
import { normalizeName } from '@ancstra/shared/name-normalize';
import {
  ensurePersonsFts,
  rebuildPersonsFts,
  PERSONS_FTS_VERSION,
  PERSONS_FTS_META_KEY,
} from '../persons-fts';
import type { FamilyDatabase } from '../index';

const PERSON_NAMES_DDL = `CREATE TABLE person_names (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL,
  given_name TEXT NOT NULL,
  surname TEXT NOT NULL,
  is_primary INTEGER NOT NULL DEFAULT 1
)`;

/** The index shape every DB created before this change has. */
const LEGACY_FTS_DDL = [
  `CREATE VIRTUAL TABLE persons_fts USING fts5(given_name, surname, content=person_names, content_rowid=rowid)`,
  `CREATE TRIGGER persons_fts_ai AFTER INSERT ON person_names BEGIN
     INSERT INTO persons_fts(rowid, given_name, surname) VALUES (new.rowid, new.given_name, new.surname);
   END`,
  `CREATE TRIGGER persons_fts_ad AFTER DELETE ON person_names BEGIN
     INSERT INTO persons_fts(persons_fts, rowid, given_name, surname) VALUES ('delete', old.rowid, old.given_name, old.surname);
   END`,
  `CREATE TRIGGER persons_fts_au AFTER UPDATE ON person_names BEGIN
     INSERT INTO persons_fts(persons_fts, rowid, given_name, surname) VALUES ('delete', old.rowid, old.given_name, old.surname);
     INSERT INTO persons_fts(rowid, given_name, surname) VALUES (new.rowid, new.given_name, new.surname);
   END`,
];

type Harness = {
  db: FamilyDatabase;
  exec: (statement: string) => Promise<void>;
  close: () => void;
};

function betterSqliteHarness(): Harness {
  const raw = new Database(':memory:');
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- better-sqlite3 handle standing in for the libsql FamilyDatabase
    db: drizzleBetter(raw) as any,
    exec: async (s) => { raw.exec(s); },
    close: () => raw.close(),
  };
}

function libsqlHarness(): Harness {
  const client = createClient({ url: ':memory:' });
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- schema-less drizzle handle
    db: drizzleLibsql({ client }) as any,
    exec: async (s) => { await client.execute(s); },
    close: () => client.close(),
  };
}

let nextId = 0;
async function addName(h: Harness, given: string, surname: string): Promise<string> {
  const id = `n${++nextId}`;
  await h.db.run(sql`INSERT INTO person_names (id, person_id, given_name, surname) VALUES (${id}, ${id}, ${given}, ${surname})`);
  return id;
}

/** Search the way apps/web/lib/queries.ts does: normalise, quoted prefix terms. */
async function search(h: Harness, query: string): Promise<string[]> {
  const terms = normalizeName(query).split(' ').filter(Boolean).map((w) => `"${w}"*`).join(' ');
  const rows = await h.db.all<{ id: string }>(sql`
    SELECT pn.id FROM persons_fts
    JOIN person_names pn ON pn.rowid = persons_fts.rowid
    WHERE persons_fts MATCH ${terms}
    ORDER BY pn.id
  `);
  return rows.map((r) => r.id);
}

async function marker(h: Harness): Promise<string | undefined> {
  const [row] = await h.db.all<{ value: string }>(
    sql`SELECT value FROM _ancstra_meta WHERE key = ${PERSONS_FTS_META_KEY}`,
  );
  return row?.value;
}

async function integrityCheck(h: Harness): Promise<void> {
  await h.db.run(sql`INSERT INTO persons_fts(persons_fts, rank) VALUES ('integrity-check', 1)`);
}

describe.each([
  ['better-sqlite3', betterSqliteHarness],
  ['libsql', libsqlHarness],
])('persons_fts (%s)', (_driver, makeHarness) => {
  it('creates the index on a fresh DB and indexes folded text', async () => {
    const h = makeHarness();
    await h.exec(PERSON_NAMES_DDL);
    const petr = await addName(h, 'Пётр', 'Дробышевский');

    expect(await ensurePersonsFts(h.db)).toBe(true);
    expect(await marker(h)).toBe(PERSONS_FTS_VERSION);

    for (const q of ['Петр', 'петр', 'ПЁТР', 'Пётр', 'ПЕТР']) {
      expect(await search(h, q)).toEqual([petr]);
    }
    await integrityCheck(h);
    h.close();
  });

  it('is idempotent: a second call with the current marker does nothing', async () => {
    const h = makeHarness();
    await h.exec(PERSON_NAMES_DDL);
    await addName(h, 'Пётр', 'Дробышевский');
    expect(await ensurePersonsFts(h.db)).toBe(true);
    expect(await ensurePersonsFts(h.db)).toBe(false);
    expect(await search(h, 'петр')).toHaveLength(1);
    h.close();
  });

  it('upgrades a DB that has the legacy default-tokenizer index', async () => {
    const h = makeHarness();
    await h.exec(PERSON_NAMES_DDL);
    for (const s of LEGACY_FTS_DDL) await h.exec(s);
    const petr = await addName(h, 'Пётр', 'Дробышевский');
    await h.exec(`INSERT INTO persons_fts(persons_fts) VALUES('rebuild')`);

    // Legacy behaviour: ё-sensitive (raw MATCH, no normalisation).
    const legacyMatch = async (term: string) =>
      h.db.all(sql`SELECT rowid FROM persons_fts WHERE persons_fts MATCH ${term}`);
    expect(await legacyMatch('"пётр"*')).toHaveLength(1);
    expect(await legacyMatch('"петр"*')).toHaveLength(0);

    expect(await ensurePersonsFts(h.db)).toBe(true);
    expect(await search(h, 'петр')).toEqual([petr]);
    expect(await search(h, 'ПЁТР')).toEqual([petr]);
    await integrityCheck(h);
    h.close();
  });

  it('rebuilds again when the stored marker is from another version', async () => {
    const h = makeHarness();
    await h.exec(PERSON_NAMES_DDL);
    await ensurePersonsFts(h.db);
    await h.exec(`UPDATE _ancstra_meta SET value = '1' WHERE key = '${PERSONS_FTS_META_KEY}'`);
    expect(await ensurePersonsFts(h.db)).toBe(true);
    expect(await marker(h)).toBe(PERSONS_FTS_VERSION);
    h.close();
  });

  it('keeps the index in sync through insert, update and delete triggers', async () => {
    const h = makeHarness();
    await h.exec(PERSON_NAMES_DDL);
    await ensurePersonsFts(h.db);

    const id = await addName(h, 'Алёна', 'Муха');
    expect(await search(h, 'алена')).toEqual([id]);

    await h.db.run(sql`UPDATE person_names SET given_name = 'Фёкла' WHERE id = ${id}`);
    expect(await search(h, 'алена')).toEqual([]);
    expect(await search(h, 'ФЕКЛА')).toEqual([id]);
    await integrityCheck(h);

    await h.db.run(sql`DELETE FROM person_names WHERE id = ${id}`);
    expect(await search(h, 'фекла')).toEqual([]);
    expect(await search(h, 'муха')).toEqual([]);
    await integrityCheck(h);
    h.close();
  });

  it('keeps й, ў, ї distinct and folds Latin diacritics like normalizeName', async () => {
    const h = makeHarness();
    await h.exec(PERSON_NAMES_DDL);
    await ensurePersonsFts(h.db);
    const andrei = await addName(h, 'Андрей', 'Дробышевский');
    const andrei2 = await addName(h, 'Андреи', 'Иванов');
    const drab = await addName(h, 'Пятро', 'Драбышэўскі');
    const jose = await addName(h, 'José', 'García');
    const lukasz = await addName(h, 'Łukasz', 'Żółkiewski');
    const ost = await addName(h, 'Søren', 'Ørsted');
    const strasse = await addName(h, 'Hans', 'Straße');

    expect(await search(h, 'андрей')).toEqual([andrei]);
    expect(await search(h, 'андреи')).toEqual([andrei2]);
    expect(await search(h, 'драбышэўскі')).toEqual([drab]);
    expect(await search(h, 'драбышэускі')).toEqual([]);
    expect(await search(h, 'jose garcia')).toEqual([jose]);
    expect(await search(h, 'José')).toEqual([jose]);
    expect(await search(h, 'lukasz')).toEqual([lukasz]);
    expect(await search(h, 'Łukasz zolkiewski')).toEqual([lukasz]);
    expect(await search(h, 'orsted')).toEqual([ost]);
    expect(await search(h, 'soren')).toEqual([ost]);
    expect(await search(h, 'strasse')).toEqual([strasse]);
    h.close();
  });

  it('rebuildPersonsFts can be called any time and leaves a consistent index', async () => {
    const h = makeHarness();
    await h.exec(PERSON_NAMES_DDL);
    await ensurePersonsFts(h.db);
    const id = await addName(h, 'Афанасий', 'Дробышевский');
    await rebuildPersonsFts(h.db);
    await rebuildPersonsFts(h.db);
    expect(await search(h, 'афанасий')).toEqual([id]);
    await integrityCheck(h);
    h.close();
  });
});
