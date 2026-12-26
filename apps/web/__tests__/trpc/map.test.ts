import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { createTestCentralDb, type TestCentralDb } from '@ancstra/db/test-fixtures';
import * as centralSchema from '@ancstra/db/central-schema';
import { createFamilyDb } from '@ancstra/db';
import { runFamilySchemaDDL } from '@ancstra/db/turso';
import { appRouter } from '@/server/api/routers/_app';
import { createCallerFactory } from '@/server/api/trpc';
import type { BaseContext } from '@/server/api/init';
import type { Role } from '@ancstra/auth';

vi.mock('@/auth', () => ({ auth: vi.fn(async () => null) }));
vi.mock('next/cache', () => ({ updateTag: vi.fn(), cacheLife: vi.fn(), cacheTag: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('@ancstra/db', async (importOriginal) => {
  const original = await importOriginal<typeof import('@ancstra/db')>();
  return { ...original, ensureFamilySchema: vi.fn(async () => undefined) };
});
vi.setConfig({ testTimeout: 30_000 });

const createCaller = createCallerFactory(appRouter);
let tmpDir: string;
let central: TestCentralDb;
let family: ReturnType<typeof createFamilyDb>;
const NOW = '2026-01-01T00:00:00.000Z';
const recent = (new Date().getFullYear() - 40) * 10000;

const as = (role: Role) =>
  createCaller({
    session: { user: { id: `u-${role}` } } as never,
    userId: `u-${role}`, familyId: 'f1', role, actualRole: role, dbFilename: 'fake.db',
    familyDb: family as never, centralDb: central as never,
  } as BaseContext);

async function person(id: string, { living = 0, unconfirmed = 0 } = {}) {
  await family.run(sql`INSERT INTO persons (id, sex, is_living, unconfirmed, created_at, updated_at) VALUES (${id}, 'U', ${living}, ${unconfirmed}, ${NOW}, ${NOW})`);
  await family.run(sql`INSERT INTO person_names (id, person_id, given_name, surname, name_type, is_primary, created_at) VALUES (${`n-${id}`}, ${id}, ${id}, 'Test', 'birth', 1, ${NOW})`);
}
async function event(id: string, owner: { person?: string; family?: string }, type: string, place: string | null, dateSort: number | null = null) {
  await family.run(sql`INSERT INTO events (id, event_type, place_text, date_sort, person_id, family_id, created_at, updated_at)
    VALUES (${id}, ${type}, ${place}, ${dateSort}, ${owner.person ?? null}, ${owner.family ?? null}, ${NOW}, ${NOW})`);
}

beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-map-'));
  const url = `file:${path.join(tmpDir, 'family.db')}`;
  await runFamilySchemaDDL(url);
  family = createFamilyDb(url);
  central = createTestCentralDb();
  await central.insert(centralSchema.users).values(
    (['owner', 'admin', 'editor', 'viewer'] as const).map((r) => ({ id: `u-${r}`, email: `${r}@x.com`, name: r, createdAt: NOW, updatedAt: NOW })),
  ).run();
  await central.insert(centralSchema.familyRegistry).values({ id: 'f1', name: 'Test', ownerId: 'u-owner', dbFilename: 'fake.db', createdAt: NOW, updatedAt: NOW }).run();
  await person('anna');
  await person('boris', { living: 1 });
  await event('anna-birth', { person: 'anna' }, 'birth', 'Минск', 18900312);
  await event('anna-death', { person: 'anna' }, 'death', 'минск ', 19500101);
  await event('anna-job', { person: 'anna' }, 'occupation', '  ');
  await event('boris-birth', { person: 'boris' }, 'birth', 'Рига', recent);
  await family.run(sql`INSERT INTO families (id, partner1_id, partner2_id, created_at, updated_at) VALUES ('fam', 'anna', 'boris', ${NOW}, ${NOW})`);
  await event('wedding', { family: 'fam' }, 'marriage', 'Вильнюс', recent + 200_000);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('map.data', () => {
  it('gives an editor every event with a place, and one place for two spellings', async () => {
    const data = await as('editor').map.data();
    expect(data.events.map((e) => e.id).sort()).toEqual(['anna-birth', 'anna-death', 'boris-birth', 'wedding']);
    expect(data.places.find((p) => p.key === 'минск')).toMatchObject({ events: 2, location: null });
    expect(data.events.find((e) => e.id === 'wedding')!.personIds).toEqual(['anna', 'boris']);
  });

  it('shows a viewer nothing about someone who may be living, not even through a wedding', async () => {
    const data = await as('viewer').map.data();
    expect(data.events.map((e) => e.id).sort()).toEqual(['anna-birth', 'anna-death']);
    expect(data.places.map((p) => p.key)).toEqual(['минск']);
    expect(JSON.stringify(data)).not.toMatch(/boris|Рига|Вильнюс/);
  });

  it('believes the family about someone alive beyond the limit, and names them to no viewer', async () => {
    await person('vera', { living: 1 });
    await event('vera-birth', { person: 'vera' }, 'birth', 'Полоцк', (new Date().getFullYear() - 104) * 10000);
    expect(JSON.stringify(await as('viewer').map.data())).toMatch(/Полоцк/);
    await family.run(sql`UPDATE persons SET living_source = 'stated' WHERE id = 'vera'`);
    expect(JSON.stringify(await as('viewer').map.data())).not.toMatch(/vera|Полоцк/);
  });

  it('leaves out unconfirmed people without a link to the family, for everyone', async () => {
    await person('stranger', { unconfirmed: 1 });
    await event('stranger-birth', { person: 'stranger' }, 'birth', 'Гродно', 18700000);
    expect(JSON.stringify(await as('owner').map.data())).not.toMatch(/stranger|Гродно/);
  });

  it('marks an event as unconfirmed only when none of its people is confirmed', async () => {
    await family.run(sql`UPDATE persons SET unconfirmed = 1 WHERE id = 'anna'`);
    const data = await as('editor').map.data();
    expect(Object.fromEntries(data.events.map((e) => [e.id, e.unconfirmed]))).toEqual({ 'anna-birth': true, 'anna-death': true, 'boris-birth': false, wedding: false });
  });

  it('leaves out deleted people', async () => {
    await family.run(sql`UPDATE persons SET deleted_at = ${NOW} WHERE id = 'anna'`);
    const data = await as('owner').map.data();
    expect(data.people.anna).toBeUndefined();
    expect(data.events.some((e) => e.id.startsWith('anna'))).toBe(false);
  });
});

describe('map pins', () => {
  it('an editor sets, moves and removes a pin; events stay as they were', async () => {
    const c = as('editor');
    await c.map.setPin({ placeText: 'Минск', lat: 53.9, lng: 27.56, match: { externalId: '625144', name: 'Минск, Беларусь' } });
    const at = async () => (await c.map.data()).places.find((p) => p.key === 'минск')!.location;
    expect(await at()).toEqual({ lat: 53.9, lng: 27.56, source: 'geonames', matchedName: 'Минск, Беларусь', externalId: '625144' });
    await c.map.setPin({ placeText: 'МИНСК', lat: 54, lng: 28 });
    expect(await at()).toEqual({ lat: 54, lng: 28, source: 'manual', matchedName: null, externalId: null });
    await c.map.removePin({ placeKey: 'минск' });
    expect(await at()).toBeNull();
    const [row] = await family.all<{ place: string }>(sql`SELECT place_text AS place FROM events WHERE id = 'anna-birth'`);
    expect(row!.place).toBe('Минск');
  });

  it('a viewer can’t change pins or use the lookup', async () => {
    const c = as('viewer');
    await expect(c.map.setPin({ placeText: 'Минск', lat: 1, lng: 1 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(c.map.removePin({ placeKey: 'минск' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(c.map.lookUp({ placeText: 'Минск', locale: 'ru' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('refuses positions off the globe and empty place texts', async () => {
    const c = as('editor');
    await expect(c.map.setPin({ placeText: 'Минск', lat: 91, lng: 0 })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(c.map.setPin({ placeText: 'Минск', lat: 0, lng: 181 })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(c.map.setPin({ placeText: ' ,. ', lat: 0, lng: 0 })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});

describe('map areas', () => {
  const square: [number, number][] = [[20, 50], [30, 50], [30, 60], [20, 60]];
  const area = { name: 'Минский уезд', color: 'moss' as const, corners: square, placeKey: 'минск' };
  const minsk = async () => (await as('editor').map.data()).places.find((p) => p.key === 'минск')!.location;

  it('stands for a place until the place gets a pin of its own', async () => {
    const c = as('editor');
    const { id } = await c.map.saveArea(area);
    expect((await c.map.data()).areas).toEqual([{ id, ...area }]);
    expect(await minsk()).toEqual({ lat: 55, lng: 25, source: 'area', matchedName: 'Минский уезд', externalId: null });
    await c.map.setPin({ placeText: 'Минск', lat: 53.9, lng: 27.56 });
    expect(await minsk()).toMatchObject({ source: 'manual' });
    await c.map.removePin({ placeKey: 'минск' });
    await c.map.removeArea({ id });
    expect(await minsk()).toBeNull();
  });

  it('changes an area, and gives a place to the latest one', async () => {
    const c = as('editor');
    const { id } = await c.map.saveArea(area);
    await c.map.saveArea({ ...area, id, name: 'Уезд', color: 'rose' });
    const second = await c.map.saveArea(area);
    const areas = (await c.map.data()).areas;
    expect(areas.find((a) => a.id === id)).toMatchObject({ name: 'Уезд', color: 'rose', placeKey: null });
    expect(areas.find((a) => a.id === second.id)!.placeKey).toBe('минск');
    await expect(c.map.saveArea({ ...area, id: 'gone' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('is read-only for viewers, and names no place they can’t see', async () => {
    const { id } = await as('editor').map.saveArea({ ...area, placeKey: 'рига' });
    const c = as('viewer');
    expect((await c.map.data()).areas).toEqual([{ id, ...area, placeKey: null }]);
    await expect(c.map.saveArea(area)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(c.map.removeArea({ id })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('spellings of one surname', () => {
  const surname = (id: string, name: string) => family.run(sql`UPDATE person_names SET surname = ${name} WHERE person_id = ${id}`);
  it('an editor joins and separates them; the names stay as written', async () => {
    await surname('anna', 'Выдумова');
    await surname('boris', 'Wydumow');
    const c = as('editor');
    await c.map.setSpellings({ surname: 'Выдумов', others: ['Wydumow'] });
    const sets = (await c.map.data()).surnameSets;
    expect(Object.keys(sets).sort()).toEqual(['wydumow', 'выдумов']);
    expect(new Set(Object.values(sets)).size).toBe(1);
    // Boris may be living, so a viewer doesn't get his name in any form.
    expect(Object.keys((await as('viewer').map.data()).surnameSets)).toEqual(['выдумов']);
    expect((await c.map.data()).people.anna!.surname).toBe('Выдумова');
    await c.map.setSpellings({ surname: 'Wydumow', others: [] });
    expect((await c.map.data()).surnameSets).toEqual({});
  });
  it('a viewer can’t', async () => {
    await expect(as('viewer').map.setSpellings({ surname: 'Test', others: ['Tést'] })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('who is whose child', () => {
  it('puts the father first, however the couple was entered, and names nobody who may be living to a viewer', async () => {
    await person('mother');
    await family.run(sql`UPDATE persons SET sex = 'F' WHERE id = 'mother'`);
    await family.run(sql`UPDATE persons SET sex = 'M' WHERE id = 'anna'`);
    await family.run(sql`INSERT INTO families (id, partner1_id, partner2_id, created_at, updated_at) VALUES ('fam2', 'mother', 'anna', ${NOW}, ${NOW})`);
    await family.run(sql`INSERT INTO children (id, family_id, person_id, created_at) VALUES ('c1', 'fam2', 'boris', ${NOW})`);
    const data = await as('viewer').map.data();
    expect(data.parents).toEqual({ boris: ['anna', 'mother'] });
    expect(data.people.boris).toBeUndefined();
  });
});

describe('map.lookUp', () => {
  const geonames = (...hits: Array<[number, number, number]>) =>
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      geonames: hits.map(([geonameId, lat, lng]) => ({ geonameId, name: 'Рига', lat, lng, countryName: 'Латвия' })),
    }))));
  const riga = async () => (await as('editor').map.data()).places.find((p) => p.key === 'рига')!.location;

  it('saves a certain match', async () => {
    vi.stubEnv('GEONAMES_USERNAME', 'someone');
    geonames([1, 56.95, 24.1]);
    expect(await as('editor').map.lookUp({ placeText: 'Рига', locale: 'ru' })).toEqual({ status: 'placed' });
    expect(await riga()).toMatchObject({ lat: 56.95, source: 'geonames', externalId: '1' });
  });

  it('saves nothing when a person has to choose, or when it fails', async () => {
    vi.stubEnv('GEONAMES_USERNAME', 'someone');
    geonames([1, 56.95, 24.1], [2, 50, 30]);
    expect(await as('editor').map.lookUp({ placeText: 'Рига', locale: 'ru' })).toMatchObject({ status: 'choose', candidates: [{ externalId: '1' }, { externalId: '2' }] });
    vi.stubEnv('GEONAMES_USERNAME', '');
    expect(await as('editor').map.lookUp({ placeText: 'Рига', locale: 'ru' })).toEqual({ status: 'failed', reason: 'not_configured' });
    expect(await riga()).toBeNull();
  });
});
