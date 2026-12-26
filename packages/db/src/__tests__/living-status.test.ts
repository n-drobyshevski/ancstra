import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import {
  createCentralDb, createFamilyDb, ensureFamilySchema, rebuildAllSummaries, refreshLiving, refreshSummary, setLivingLimit,
} from '../index';
import { runFamilySchemaDDL } from '../turso';

vi.setConfig({ testTimeout: 30_000 });

let tmpDir: string | null = null;
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  tmpDir = null;
});

const NOW = '2026-01-01T00:00:00.000Z';
const YEAR = new Date().getFullYear();
type Db = ReturnType<typeof createFamilyDb>;

/** A database as it is after opening it once; `untouched` is one no process has opened yet. */
async function freshDb({ untouched = false } = {}) {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-living-'));
  // Nothing in these tests may look at the real central database.
  vi.stubEnv('ANCSTRA_DATA_DIR', tmpDir);
  const url = `file:${path.join(tmpDir, 'family.db')}`;
  await runFamilySchemaDDL(url);
  const db = createFamilyDb(url);
  if (!untouched) await ensureFamilySchema(db);
  return { db, url };
}

async function person(db: Db, id: string, o: { sex?: string; living?: number; source?: string; born?: number } = {}) {
  await db.run(sql`
    INSERT INTO persons (id, sex, is_living, living_source, created_at, updated_at)
    VALUES (${id}, ${o.sex ?? 'U'}, ${o.living ?? 1}, ${o.source ?? null}, ${NOW}, ${NOW})`);
  await db.run(sql`
    INSERT INTO person_names (id, person_id, given_name, surname, is_primary, created_at) VALUES (${`n-${id}`}, ${id}, ${id}, 'Testov', 1, ${NOW})`);
  if (o.born) await event(db, id, 'birth', o.born);
}
const event = (db: Db, personId: string, type: string, year: number) => db.run(sql`
  INSERT INTO events (id, person_id, event_type, date_original, date_sort, created_at, updated_at)
  VALUES (${`${type}-${personId}`}, ${personId}, ${type}, ${String(year)}, ${year * 10000}, ${NOW}, ${NOW})`);
async function family(db: Db, id: string, p1: string | null, p2: string | null, kids: string[] = [], status = 'confirmed') {
  await db.run(sql`
    INSERT INTO families (id, partner1_id, partner2_id, validation_status, created_at, updated_at) VALUES (${id}, ${p1}, ${p2}, ${status}, ${NOW}, ${NOW})`);
  for (const kid of kids) {
    await db.run(sql`INSERT INTO children (id, family_id, person_id, created_at) VALUES (${`${id}-${kid}`}, ${id}, ${kid}, ${NOW})`);
  }
}
/** `id: 1/dates`, for everyone who is not deleted. */
async function stored(db: Db) {
  const rows = await db.all<{ id: string; l: number; s: string | null }>(sql`SELECT id, is_living AS l, living_source AS s FROM persons WHERE deleted_at IS NULL`);
  return Object.fromEntries(rows.map((r) => [r.id, `${r.l}/${r.s}`]));
}

describe('refreshLiving', () => {
  it('clears undated relatives of someone from the 1700s, in the summaries too', async () => {
    const { db } = await freshDb();
    for (const id of ['wife', 'son', 'grandson', 'loner']) await person(db, id);
    await person(db, 'ivan', { sex: 'M' });
    await family(db, 'f1', 'ivan', 'wife', ['son']);
    await family(db, 'f2', 'son', null, ['grandson']);
    await rebuildAllSummaries(db);
    expect(new Set(Object.values(await stored(db)))).toEqual(new Set(['1/none']));

    // One date on one person settles it for relatives two steps away.
    await event(db, 'ivan', 'birth', 1750);
    await refreshSummary(db, 'ivan');
    expect(await stored(db)).toEqual({ ivan: '0/dates', wife: '0/relatives', son: '0/relatives', grandson: '0/relatives', loner: '1/none' });
    const summaries = await db.all<{ person_id: string; is_living: number; completeness: number }>(
      sql`SELECT person_id, is_living, completeness FROM person_summary ORDER BY person_id`);
    expect(Object.fromEntries(summaries.map((r) => [r.person_id, r.is_living]))).toEqual({ ivan: 0, wife: 0, son: 0, grandson: 0, loner: 1 });

    // The score of a deceased person counts the missing death: the same as after a full rebuild.
    await rebuildAllSummaries(db);
    expect(await db.all(sql`SELECT person_id, is_living, completeness FROM person_summary ORDER BY person_id`)).toEqual(summaries);

    // And back again when the date turns out to be wrong.
    await db.run(sql`DELETE FROM events`);
    await refreshSummary(db, 'ivan');
    expect(new Set(Object.values(await stored(db)))).toEqual(new Set(['1/none']));
  });

  it('keeps what a person said, except over a death', async () => {
    const { db } = await freshDb();
    await person(db, 'aunt', { born: YEAR - 104, living: 1, source: 'stated' });
    await person(db, 'uncle', { living: 0, source: 'stated' });
    await refreshLiving(db);
    expect(await stored(db)).toEqual({ aunt: '1/stated', uncle: '0/stated' });
    await event(db, 'aunt', 'death', YEAR);
    await refreshLiving(db);
    expect(await stored(db)).toEqual({ aunt: '0/dates', uncle: '0/stated' });
  });

  it('does not count proposed relationships or deleted people as evidence', async () => {
    const { db } = await freshDb();
    await person(db, 'old', { born: 1800 });
    await person(db, 'maybe-child');
    await person(db, 'wife');
    await family(db, 'f1', 'old', null, ['maybe-child'], 'proposed');
    await family(db, 'f2', 'old', 'wife');
    await refreshLiving(db);
    expect(await stored(db)).toMatchObject({ 'maybe-child': '1/none', wife: '0/relatives' });
    await db.run(sql`UPDATE persons SET deleted_at = ${NOW} WHERE id = 'old'`);
    await refreshLiving(db);
    expect(await stored(db)).toEqual({ 'maybe-child': '1/none', wife: '1/none' });
  });

  it('changes neither the version nor the time of the last edit, and nothing on a second run', async () => {
    const { db } = await freshDb();
    await person(db, 'old', { born: 1800 });
    expect(await refreshLiving(db)).toBe(1);
    expect(await db.all(sql`SELECT version, updated_at FROM persons`)).toEqual([{ version: 1, updated_at: NOW }]);
    expect(await refreshLiving(db)).toBe(0);
  });

  it('uses the limit of the family', async () => {
    const { db } = await freshDb();
    await person(db, 'gran', { born: YEAR - 110 });
    await refreshLiving(db);
    expect(await stored(db)).toEqual({ gran: '0/dates' });
    expect(await setLivingLimit(db, 120)).toBe(1);
    expect(await stored(db)).toEqual({ gran: '1/dates' });
  });
});

describe('opening a family from before the source was stored', () => {
  it('works everyone out once and keeps people already marked as deceased', async () => {
    const { db, url } = await freshDb({ untouched: true });
    await db.run(sql`ALTER TABLE persons DROP COLUMN living_source`);
    const old = async (id: string, living: number, born?: number) => {
      await db.run(sql`INSERT INTO persons (id, is_living, created_at, updated_at) VALUES (${id}, ${living}, ${NOW}, ${NOW})`);
      if (born) await event(db, id, 'birth', born);
    };
    await old('ancestor', 1, 1760);
    await old('his-child', 1);
    await old('nobody-knows', 1);
    await old('cousin', 1, 1990);
    await old('dead-cousin', 0, 1990);
    await old('dead-undated', 0);
    await old('dead-old', 0, 1850);
    await family(db, 'f1', 'ancestor', null, ['his-child']);

    await ensureFamilySchema(db, url);
    const expected = {
      ancestor: '0/dates', 'his-child': '0/relatives', 'nobody-knows': '1/none', cousin: '1/dates',
      'dead-cousin': '0/stated', 'dead-undated': '0/stated', 'dead-old': '0/dates',
    };
    expect(await stored(db)).toEqual(expected);
    await ensureFamilySchema(db);
    expect(await stored(db)).toEqual(expected);
  });

  it('is worked out again in a new year', async () => {
    const { db } = await freshDb({ untouched: true });
    await person(db, 'gran', { born: YEAR - 99 });
    await ensureFamilySchema(db);
    expect(await stored(db)).toEqual({ gran: '1/dates' });
    vi.useFakeTimers({ now: new Date(YEAR + 1, 0, 2), toFake: ['Date'] });
    await ensureFamilySchema(db);
    expect(await stored(db)).toEqual({ gran: '0/dates' });
  });

  it('takes the limit from the central database, also when it changed there', async () => {
    const { db, url } = await freshDb({ untouched: true });
    const central = createCentralDb(`file:${path.join(tmpDir!, 'ancstra.sqlite')}`);
    await central.run(sql`CREATE TABLE family_registry (id TEXT, db_filename TEXT, living_threshold_years INTEGER)`);
    await central.run(sql`INSERT INTO family_registry VALUES ('f', ${url}, 130)`);
    await person(db, 'gran', { born: YEAR - 110 });
    await ensureFamilySchema(db, url);
    expect(await stored(db)).toEqual({ gran: '1/dates' });
    await central.run(sql`UPDATE family_registry SET living_threshold_years = 90`);
    const { ensureLiving } = await import('../living-status');
    expect(await ensureLiving(db, url)).toBe(1);
    expect(await stored(db)).toEqual({ gran: '0/dates' });
  });
});
