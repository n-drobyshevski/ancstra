// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';

vi.mock('@/lib/auth/api-guard', () => ({
  withAuth: vi.fn(),
  withOptimisticLock: vi.fn(),
  logAndInvalidate: vi.fn(),
  handleAuthError: (err: unknown) => { throw err; },
}));
vi.mock('next/cache', () => ({ revalidateTag: vi.fn() }));

import { createFamilyDb, ensureFamilySchema, type FamilyDatabase } from '@ancstra/db';
import { runFamilySchemaDDL } from '@ancstra/db/turso';
import { revalidateTag } from 'next/cache';
import { PUT } from '@/app/api/persons/[id]/route';
import { withAuth, logAndInvalidate } from '@/lib/auth/api-guard';

// PUT /api/persons/[id] on libsql with the full family schema (the shared
// updatePerson function runs the optimistic lock inside the transaction).

const NOW = '2026-01-01T00:00:00.000Z';
let dir: string;
let db: FamilyDatabase;

const put = (id: string, body: unknown) =>
  PUT(new Request(`http://t/api/persons/${id}`, { method: 'PUT', body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

const modifiers = async (id: string) =>
  db.all<{ event_type: string; date_original: string | null; date_modifier: string | null; date_end_sort: number | null }>(
    sql`SELECT event_type, date_original, date_modifier, date_end_sort FROM events WHERE person_id = ${id} ORDER BY event_type`);

const events = async (id: string) =>
  db.all<{ event_type: string; date_original: string | null; date_sort: number | null; place_text: string | null }>(
    sql`SELECT event_type, date_original, date_sort, place_text FROM events WHERE person_id = ${id} ORDER BY event_type`);

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'ancstra-put-person-'));
  const url = `file:${path.join(dir, 'family.sqlite').replaceAll('\\', '/')}`;
  await runFamilySchemaDDL(url);
  db = createFamilyDb(url);
  await ensureFamilySchema(db);
  vi.mocked(withAuth).mockResolvedValue({ ctx: { userId: 'u1' }, familyDb: db, centralDb: {} } as never);
  vi.mocked(logAndInvalidate).mockClear();
  await db.run(sql`INSERT INTO persons (id, sex, is_living, notes, created_at, updated_at) VALUES ('p1', 'M', 0, 'old note', ${NOW}, ${NOW})`);
  await db.run(sql`INSERT INTO person_names (id, person_id, given_name, surname, is_primary, created_at) VALUES ('n1', 'p1', 'Piotr', 'Testowski', 1, ${NOW})`);
  await db.run(sql`INSERT INTO events (id, event_type, date_original, date_sort, place_text, person_id, created_at, updated_at) VALUES ('e1', 'birth', '1850', 18500101, 'Oldtown', 'p1', ${NOW}, ${NOW})`);
});

afterEach(() => {
  (db as unknown as { $client: { close(): void } }).$client.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('PUT /api/persons/[id]', () => {
  it('stores the parsed modifier when a date is edited, and goes back to exact', async () => {
    await put('p1', { birthDate: 'BEF 1900' });
    expect(await modifiers('p1')).toEqual([{ event_type: 'birth', date_original: 'BEF 1900', date_modifier: 'before', date_end_sort: null }]);
    await put('p1', { birthDate: '1900' });
    expect((await modifiers('p1'))[0]).toMatchObject({ date_original: '1900', date_modifier: 'exact' });
    await put('p1', { deathDate: 'до 1561' });
    expect((await modifiers('p1')).find((e) => e.event_type === 'death')).toMatchObject({ date_modifier: 'before' });
    await put('p1', { birthDate: 'bet 1880 and 1890' });
    expect((await modifiers('p1'))[0]).toMatchObject({ date_modifier: 'between', date_end_sort: 18900101 });
    await put('p1', { birthDate: '' });
    expect((await modifiers('p1'))[0]).toMatchObject({ date_original: null, date_modifier: null, date_end_sort: null });
  });

  it('updates name, sex, notes and upserts events; undefined keeps, empty string clears', async () => {
    const res = await put('p1', { givenName: 'Paweł', sex: 'F', birthPlace: '', deathDate: '1910', deathPlace: 'Newtown' });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ id: 'p1', givenName: 'Paweł', surname: 'Testowski', sex: 'F', notes: 'old note', birthDate: '1850', birthPlace: null, deathDate: '1910', deathPlace: 'Newtown' });
    expect((await events('p1')).map((e) => [e.event_type, e.date_original, e.place_text])).toEqual([
      ['birth', '1850', null], ['death', '1910', 'Newtown'],
    ]);
    expect(logAndInvalidate).toHaveBeenCalledOnce();
  });

  it('answers 409 with the current row when the version is stale, and writes nothing', async () => {
    const ok = await put('p1', { notes: 'v2', version: 1 });
    expect(ok.status).toBe(200);
    const stale = await put('p1', { notes: 'lost update', givenName: 'Nobody', birthDate: '1999', version: 1 });
    expect(stale.status).toBe(409);
    const body = await stale.json();
    expect(body.error).toBe('Conflict');
    expect(body.current).toMatchObject({ id: 'p1', notes: 'v2', version: 2 });
    const name = await db.all<{ given_name: string }>(sql`SELECT given_name FROM person_names WHERE id = 'n1'`);
    expect(name[0].given_name).toBe('Piotr');
    expect((await events('p1'))[0].date_original).toBe('1850');
  });

  it('bumps the version on every edit, with or without one in the request', async () => {
    await put('p1', { notes: 'a' });
    await put('p1', { notes: 'b', version: 2 });
    const row = await db.all<{ version: number }>(sql`SELECT version FROM persons WHERE id = 'p1'`);
    expect(row[0].version).toBe(3);
  });

  it('answers 404 for an unknown or deleted person and 400 for an empty body', async () => {
    expect((await put('nope', { notes: 'x' })).status).toBe(404);
    await db.run(sql`UPDATE persons SET deleted_at = ${NOW} WHERE id = 'p1'`);
    expect((await put('p1', { notes: 'x' })).status).toBe(404);
    expect((await put('p1', {})).status).toBe(400);
  });

  it('sets and clears the unconfirmed mark', async () => {
    const mark = async () => (await db.all<{ unconfirmed: number }>(sql`SELECT unconfirmed FROM persons WHERE id = 'p1'`))[0].unconfirmed;
    vi.mocked(revalidateTag).mockClear();
    const res = await put('p1', { unconfirmed: true, base: { unconfirmed: false } });
    expect(await res.json()).toMatchObject({ unconfirmed: true });
    expect(await mark()).toBe(1);
    expect(vi.mocked(revalidateTag).mock.calls.map(([tag]) => tag)).toContain('quality');

    expect((await put('p1', { unconfirmed: false, base: { unconfirmed: true } })).status).toBe(200);
    expect(await mark()).toBe(0);
  });

  describe('with `base`, the values the editor started from', () => {
    it('refuses a field someone else changed meanwhile, names it, and writes nothing', async () => {
      await put('p1', { birthDate: '1851', base: { birthDate: '1850' } });
      const res = await put('p1', { birthDate: '1852', notes: 'mine', base: { birthDate: '1850', notes: 'old note' } });
      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body).toMatchObject({ error: 'Conflict', fields: ['birthDate'] });
      expect(body.current).toMatchObject({ id: 'p1', birthDate: '1851', notes: 'old note', version: 2 });
      expect((await events('p1'))[0].date_original).toBe('1851');
      const [row] = await db.all<{ notes: string; version: number }>(sql`SELECT notes, version FROM persons WHERE id = 'p1'`);
      expect(row).toMatchObject({ notes: 'old note', version: 2 });
    });

    it('accepts edits of different fields made from the same starting point', async () => {
      const [a, b] = await Promise.all([
        put('p1', { birthDate: '1851', base: { birthDate: '1850' } }),
        put('p1', { notes: 'from the other browser', base: { notes: 'old note' } }),
      ]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect((await events('p1'))[0].date_original).toBe('1851');
      const [row] = await db.all<{ notes: string }>(sql`SELECT notes FROM persons WHERE id = 'p1'`);
      expect(row.notes).toBe('from the other browser');
    });

    it('lets only one of two simultaneous edits of the same field through', async () => {
      const statuses = (await Promise.all([
        put('p1', { notes: 'one', base: { notes: 'old note' } }),
        put('p1', { notes: 'two', base: { notes: 'old note' } }),
      ])).map((r) => r.status).sort();
      expect(statuses).toEqual([200, 409]);
    });

    it('notices an event edited elsewhere, which does not bump the version', async () => {
      await db.run(sql`UPDATE events SET place_text = 'Newtown' WHERE id = 'e1'`);
      const res = await put('p1', { birthPlace: 'Mine', base: { birthPlace: 'Oldtown' } });
      expect(res.status).toBe(409);
      expect((await res.json()).fields).toEqual(['birthPlace']);
    });

    it('treats empty, missing and padded values as the same starting point', async () => {
      expect((await put('p1', { deathDate: '1910', base: { deathDate: '' } })).status).toBe(200);
      expect((await put('p1', { deathPlace: 'X', base: { deathPlace: null } })).status).toBe(200);
      expect((await put('p1', { birthPlace: 'Y', base: { birthPlace: ' Oldtown ' } })).status).toBe(200);
    });

    it('is no conflict when both people typed the same value', async () => {
      await put('p1', { notes: 'same', base: { notes: 'old note' } });
      expect((await put('p1', { notes: 'same', base: { notes: 'old note' } })).status).toBe(200);
    });

    it('checks names, sex and the living flag too', async () => {
      const res = await put('p1', {
        givenName: 'A', surname: 'B', sex: 'F', isLiving: true,
        base: { givenName: 'Other', surname: 'Other', sex: 'U', isLiving: true },
      });
      expect((await res.json()).fields).toEqual(['givenName', 'surname', 'sex', 'isLiving']);
      const ok = await put('p1', {
        givenName: 'A', surname: 'B', sex: 'F', isLiving: true,
        base: { givenName: 'Piotr', surname: 'Testowski', sex: 'M', isLiving: false },
      });
      expect(ok.status).toBe(200);
    });

    it('needs something to change besides `base`', async () => {
      expect((await put('p1', { base: { notes: 'old note' } })).status).toBe(400);
    });
  });

  it('edits the birth event the page shows when a person has two', async () => {
    // The detail view shows the earliest dated one; this row was added later.
    await db.run(sql`INSERT INTO events (id, event_type, date_original, date_sort, person_id, created_at, updated_at) VALUES ('e0', 'birth', '1849', 18490101, 'p1', ${NOW}, ${NOW})`);
    const res = await put('p1', { birthDate: '1848', base: { birthDate: '1849' } });
    expect(res.status).toBe(200);
    expect((await res.json()).birthDate).toBe('1848');
    const rows = await db.all<{ id: string; date_original: string }>(sql`SELECT id, date_original FROM events ORDER BY id`);
    expect(rows).toEqual([{ id: 'e0', date_original: '1848' }, { id: 'e1', date_original: '1850' }]);
  });

  describe('living status', () => {
    const status = async (id = 'p1') =>
      (await db.all<{ is_living: number; living_source: string }>(sql`SELECT is_living, living_source FROM persons WHERE id = ${id}`))[0];
    beforeEach(async () => {
      await db.run(sql`INSERT INTO persons (id, sex, created_at, updated_at) VALUES ('p2', 'F', ${NOW}, ${NOW})`);
      await db.run(sql`INSERT INTO person_names (id, person_id, given_name, surname, is_primary, created_at) VALUES ('n2', 'p2', 'Anna', 'Testowska', 1, ${NOW})`);
    });

    it('is worked out from the dates that are entered', async () => {
      expect(await (await put('p2', { notes: 'x' })).json()).toMatchObject({ isLiving: true, livingSource: 'none' });
      expect(await (await put('p2', { birthDate: '1990' })).json()).toMatchObject({ isLiving: true, livingSource: 'dates' });
      expect(await (await put('p2', { deathDate: '2010' })).json()).toMatchObject({ isLiving: false, livingSource: 'dates' });
      expect(await (await put('p2', { deathDate: '' })).json()).toMatchObject({ isLiving: true, livingSource: 'dates', deathDate: null });
      expect(await (await put('p2', { birthDate: '1790' })).json()).toMatchObject({ isLiving: false, livingSource: 'dates' });
    });

    it('an emptied or never filled death leaves no death behind, unless something still cites it', async () => {
      const deaths = () => db.all<{ id: string }>(sql`SELECT id FROM events WHERE person_id = 'p2' AND event_type = 'death'`);
      await put('p2', { deathDate: '', deathPlace: '' });
      expect(await deaths()).toEqual([]);
      await put('p2', { deathDate: '1910', deathPlace: 'Newtown' });
      await put('p2', { deathDate: '' });
      expect(await deaths()).toHaveLength(1);
      await put('p2', { deathPlace: '' });
      expect(await deaths()).toEqual([]);
      expect(await status('p2')).toEqual({ is_living: 1, living_source: 'none' });

      await put('p2', { deathDate: '1910' });
      await db.run(sql`INSERT INTO sources (id, title, created_at, updated_at) VALUES ('src', 'Register', ${NOW}, ${NOW})`);
      await db.run(sql`INSERT INTO source_citations (id, source_id, event_id, created_at) VALUES ('cit', 'src', ${(await deaths())[0].id}, ${NOW})`);
      await put('p2', { deathDate: '' });
      expect(await deaths()).toHaveLength(1);
      expect(await db.all(sql`SELECT id FROM source_citations`)).toHaveLength(1);
    });

    it('is what somebody says, until they leave it to the dates again', async () => {
      await put('p2', { isLiving: false });
      expect(await status('p2')).toEqual({ is_living: 0, living_source: 'stated' });
      await put('p2', { isLiving: true });
      expect(await status('p2')).toEqual({ is_living: 1, living_source: 'stated' });
      await put('p2', { isLiving: null, base: { isLiving: true } });
      expect(await status('p2')).toEqual({ is_living: 1, living_source: 'none' });
    });

    it('saying that someone is deceased counts as a change even when the dates agree', async () => {
      await put('p2', { birthDate: '1790' });
      expect(await status('p2')).toEqual({ is_living: 0, living_source: 'dates' });
      await put('p2', { isLiving: false, base: { isLiving: null } });
      await put('p2', { birthDate: '1990' });
      expect(await status('p2')).toEqual({ is_living: 0, living_source: 'stated' });
    });

    it('refuses to replace what someone else said meanwhile', async () => {
      await put('p2', { isLiving: true });
      const res = await put('p2', { isLiving: false, base: { isLiving: null } });
      expect(res.status).toBe(409);
      expect((await res.json()).fields).toEqual(['isLiving']);
    });
  });
});
