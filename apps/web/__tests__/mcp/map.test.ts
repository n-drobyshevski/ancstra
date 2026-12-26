/** Map tools through the real /api/mcp route: reading is open to viewers, writing needs tree:edit and an editor. */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import * as centralSchema from '@ancstra/db/central-schema';
import { setupMcpFamily, insertPerson, seedToken, callTool } from './harness';

const mcp = setupMcpFamily({
  familyName: 'Testovas',
  tmpPrefix: 'ancstra-mcp-map-',
  seed: async (db) => {
    await insertPerson(db, { id: 'p-a', given: 'Karl', surname: 'Exampleson', birth: '1900', birthPlace: 'Northvale, Eastland', death: '1970' });
    await insertPerson(db, { id: 'p-b', given: 'Anna', surname: 'Exampleson', sex: 'F', birth: '1905', birthPlace: 'Eastland district', death: '1980' });
    await insertPerson(db, { id: 'p-live', given: 'Ivan', surname: 'Zzlivingtestova', living: true, birth: '1990', birthPlace: 'Secretville' });
    await db.run(sql`UPDATE events SET date_sort = date_original * 10000`);
  },
  beforeEachTest: async ({ familyDb }) => {
    await familyDb.run(sql`DELETE FROM place_locations`);
    await familyDb.run(sql`DELETE FROM map_areas`);
  },
});
const reader = () => seedToken(mcp, ['research']);
const editor = () => seedToken(mcp, ['research', 'tree:edit']);
const SQUARE = [{ lat: 50, lng: 20 }, { lat: 50, lng: 30 }, { lat: 60, lng: 30 }, { lat: 60, lng: 20 }];

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await mcp.central.update(centralSchema.familyMembers).set({ role: 'owner' }).run();
});

describe('pins', () => {
  it('are set, moved only when told to, reported with their earlier position, and removed', async () => {
    const ed = await editor();
    const pin = { place: 'northvale,  eastland', lat: 55, lng: 25 };
    expect((await callTool(ed, 'set_map_pins', { pins: [pin] })).data.set).toEqual([{ ...pin, before: null }]);
    // The same position again is no move.
    expect((await callTool(ed, 'set_map_pins', { pins: [pin] })).isError).toBe(false);
    const other = { place: 'Eastland district', lat: 50, lng: 20 };
    const refused = await callTool(ed, 'set_map_pins', { pins: [other, { ...pin, lat: 56 }] });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('already has a pin at 55, 25');
    expect((await callTool(ed, 'get_map', { status: 'with_pin' })).data.places).toEqual([expect.objectContaining({ lat: 55 })]);
    const moved = await callTool(ed, 'set_map_pins', { pins: [{ ...pin, lat: 56 }], move_existing: true });
    expect(moved.data.set[0].before).toEqual({ lat: 55, lng: 25 });

    const map = await callTool(await reader(), 'get_map', { status: 'with_pin' });
    expect(map.data.places).toEqual([{ place: 'Northvale, Eastland', events: 1, years: '1900', lat: 56, lng: 25, pin: 'manual' }]);
    expect(map.data.url).toMatch(/\/map$/);

    const gone = await callTool(ed, 'set_map_pins', { remove: ['Northvale, Eastland'] });
    expect(gone.data.removed).toEqual([{ place: 'Northvale, Eastland', before: { lat: 56, lng: 25 } }]);
  });

  it('are not moved behind the back of get_map, which can’t list every place', async () => {
    await mcp.familyDb.run(sql`INSERT INTO place_locations (place_key, place_text, latitude, longitude, source, created_by, updated_at)
      VALUES ('secretville', 'Secretville', 1, 2, 'manual', 'u', '2026-01-01')`);
    const ed = await editor();
    expect((await callTool(ed, 'get_map', { status: 'with_pin' })).data.places).toEqual([]);
    expect((await callTool(ed, 'set_map_pins', { pins: [{ place: 'Secretville', lat: 3, lng: 4 }] })).isError).toBe(true);
    const beside = await callTool(ed, 'set_map_pins', { pins: [{ place: 'Northvale, Eastland', lat: 1.003, lng: 2 }] });
    expect(beside.data.set[0].near).toBeUndefined();
    expect(beside.text).not.toContain('Secretville');
  });

  it('name pins so close that they may be the same place', async () => {
    const ed = await editor();
    await callTool(ed, 'set_map_pins', { pins: [{ place: 'Northvale, Eastland', lat: 55, lng: 25 }] });
    const r = await callTool(ed, 'set_map_pins', { pins: [{ place: 'Eastland district', lat: 55.004, lng: 25 }] });
    expect(r.data.set[0].near).toEqual([{ place: 'Northvale, Eastland', metres: 440, lat: 55, lng: 25 }]);
  });

  it('save nothing when one place is not in the tree', async () => {
    const ed = await editor();
    const r = await callTool(ed, 'set_map_pins', { pins: [{ place: 'Northvale, Eastland', lat: 55, lng: 25 }, { place: 'Nortvale', lat: 55, lng: 25 }] });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('Nortvale');
    expect((await callTool(ed, 'get_map', { status: 'with_pin' })).data.places).toEqual([]);
  });

  it('need the tree:edit scope and an editor', async () => {
    const calls = [
      ['set_map_pins', { pins: [{ place: 'Northvale, Eastland', lat: 1, lng: 1 }] }],
      ['save_map_area', { name: 'X', corners: SQUARE }],
      ['delete_map_area', { area_id: 'x' }],
    ] as const;
    const rd = await reader();
    const ed = await editor();
    for (const [tool, args] of calls) expect((await callTool(rd, tool, args)).text, tool).toContain("'tree:edit' scope");
    await mcp.central.update(centralSchema.familyMembers).set({ role: 'viewer' }).run();
    for (const [tool, args] of calls) expect((await callTool(ed, tool, args)).text, tool).toContain('Not allowed');
    expect((await callTool(rd, 'get_map', {})).isError).toBe(false);
  });
});

describe('reading', () => {
  it('leaves out places known only from someone who may be living, also for the owner', async () => {
    const map = await callTool(await reader(), 'get_map', {});
    expect(map.text).not.toMatch(/Secretville|Zzliving/);
    expect(map.data.totals.places).toBe(map.data.places.length);
  });

  it('gives a person’s path, and refuses one for the living', async () => {
    const ed = await editor();
    await callTool(ed, 'set_map_pins', { pins: [{ place: 'Northvale, Eastland', lat: 55, lng: 25 }] });
    const path = await callTool(ed, 'get_map', { person_id: 'p-a' });
    expect(path.data.person).toMatchObject({ id: 'p-a', name: 'Karl Exampleson' });
    expect(path.data.stops[0]).toMatchObject({ number: 1, place: 'Northvale, Eastland', lat: 55, lng: 25 });
    expect(path.data.url).toMatch(/\/map\?person=p-a$/);
    expect((await callTool(ed, 'get_map', { person_id: 'p-live' })).isError).toBe(true);
    expect((await callTool(ed, 'get_map', { person_id: 'nobody' })).isError).toBe(true);
  });
});

describe('areas', () => {
  it('are outlined, stand for a place, change field by field and go away', async () => {
    const ed = await editor();
    const made = await callTool(ed, 'save_map_area', { name: 'Eastland district, 1897', corners: SQUARE, place: 'Eastland district' });
    expect(made.data).toMatchObject({ colour: 'moss', standsFor: 'Eastland district', events: 1, years: '1905', places: ['Eastland district'] });
    await callTool(ed, 'save_map_area', { area_id: made.data.id, colour: 'rose' });
    const map = await callTool(ed, 'get_map', { include_corners: true });
    expect(map.data.areas).toEqual([expect.objectContaining({ name: 'Eastland district, 1897', colour: 'rose', corners: SQUARE, standsFor: 'Eastland district' })]);
    expect(map.data.places.find((p: { place: string }) => p.place === 'Eastland district')).toMatchObject({ lat: 55, lng: 25, pin: 'area' });
    const gone = await callTool(ed, 'delete_map_area', { area_id: made.data.id });
    expect(gone.data.corners).toEqual(SQUARE);
    expect((await callTool(ed, 'delete_map_area', { area_id: made.data.id })).isError).toBe(true);
    const log = await mcp.central.select({ action: centralSchema.activityFeed.action }).from(centralSchema.activityFeed).all();
    expect(log.map((l) => l.action)).toEqual(expect.arrayContaining(['map_area_saved', 'map_area_deleted']));
  });

  it('are refused without a shape, a name or a known place', async () => {
    const ed = await editor();
    expect((await callTool(ed, 'save_map_area', { name: 'X' })).isError).toBe(true);
    expect((await callTool(ed, 'save_map_area', { name: 'X', corners: SQUARE.slice(0, 2) })).text).toContain('three corners');
    expect((await callTool(ed, 'save_map_area', { name: 'X', corners: SQUARE, place: 'Atlantis' })).text).toContain('Atlantis');
    expect((await callTool(ed, 'get_map', {})).data.areas).toEqual([]);
  });
});

describe('look_up_places', () => {
  it('returns matches without saving them, and says when it is not set up', async () => {
    const ed = await editor();
    vi.stubEnv('GEONAMES_USERNAME', '');
    expect((await callTool(ed, 'look_up_places', { places: ['Northvale, Eastland'] })).text).toContain('not set up');
    vi.stubEnv('GEONAMES_USERNAME', 'someone');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ geonames: [{ geonameId: 7, name: 'Millbrook', lat: 1, lng: 2, countryName: 'Eastland' }] }))));
    const r = await callTool(ed, 'look_up_places', { places: ['Millbrook'] });
    expect(r.data.results[0].sure).toMatchObject({ geonames_id: '7', lat: 1, lng: 2 });
    expect((await callTool(ed, 'get_map', { status: 'with_pin' })).data.places).toEqual([]);
  });
});
