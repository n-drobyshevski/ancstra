import type { McpServer } from '@modelcontextprotocol/server';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { logActivity } from '@ancstra/auth';
import type { FamilyDatabase } from '@ancstra/db';
import { TREE_GROUP_COLORS } from '@ancstra/db/vocab';
import { getLivingThreshold } from '@/lib/auth/living-threshold';
import { areaSchema, isInside, MAX_CORNERS, type MapArea } from '@/lib/map/areas';
import { isLookupConfigured, lookUpPlace, PlaceLookupError } from '@/lib/map/geonames';
import { loadMapData, type MapData, type MapEvent, type MapPlace } from '@/lib/map/map-data';
import { buildPath, buildPins, nearbySpots, yearsLabel } from '@/lib/map/pins';
import { MAX_PLACE_TEXT, placeKey } from '@/lib/map/place-key';
import { listAreas, removeArea, removePin, saveArea, savePin } from '@/lib/map/service';
import { McpToolError, openFamily, type McpFamilyContext } from '../auth';
import { publicOrigin } from '../oauth';
import { assertNotLiving, maskPersonsById } from '../privacy';
import { TREE_EDIT_SCOPE } from '../token-constants';
import { runTool, type ToolEnv } from '../tool-kit';
import { familyArg, READ_ONLY } from './shared';

const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const MAX_PINS = 50;
const MAX_LOOKUPS = 10;
const PAGE = 100;

const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);
const placeArg = z.string().trim().min(1).max(MAX_PLACE_TEXT);

/** People who may be living are left out with all their events, whoever asks. */
async function readMap(fam: McpFamilyContext, centralDb: ToolEnv['centralDb']): Promise<MapData> {
  return loadMapData(fam.db, { hideLivingAfterYears: await getLivingThreshold(centralDb, fam.familyId) });
}

/** Keys of every place the tree names, so that no pin is left hanging on a typo. */
async function placesInTree(db: FamilyDatabase): Promise<Map<string, string>> {
  const rows = await db.all<{ text: string }>(sql`SELECT DISTINCT place_text AS text FROM events WHERE TRIM(COALESCE(place_text, '')) <> ''`);
  return new Map(rows.map(({ text }) => [placeKey(text), text.replace(/\s+/g, ' ').trim()]));
}

function presentPlace(place: MapPlace, events: MapEvent[], areas: MapArea[]) {
  const at = place.location;
  const unconfirmed = events.filter((e) => e.unconfirmed).length;
  return {
    place: place.text,
    events: place.events,
    ...(unconfirmed > 0 && { unconfirmed }),
    years: yearsLabel(events),
    ...(at && {
      lat: at.lat,
      lng: at.lng,
      pin: at.source,
      ...(at.matchedName && { matchedName: at.matchedName }),
      ...(areas.length > 0 && { areas: areas.filter((a) => isInside(a.corners, at)).map((a) => a.name) }),
    }),
  };
}

function presentArea(area: MapArea, data: MapData, withCorners: boolean) {
  const inside = buildPins(data.places, data.events).filter((p) => isInside(area.corners, p));
  const events = inside.flatMap((p) => p.events);
  return {
    id: area.id,
    name: area.name,
    colour: area.color,
    standsFor: data.places.find((p) => p.key === area.placeKey)?.text ?? null,
    events: events.length,
    years: yearsLabel(events),
    places: inside.flatMap((p) => p.places.map((q) => q.text)),
    ...(withCorners && { corners: area.corners.map(([x, y]) => ({ lat: y, lng: x })) }),
  };
}

interface GetMapInput {
  family?: string;
  status?: 'all' | 'with_pin' | 'without_pin';
  place_query?: string;
  person_id?: string;
  include_corners?: boolean;
  offset?: number;
}
interface SetPinsInput {
  family?: string;
  pins?: { place: string; lat: number; lng: number; geonames_id?: string; matched_name?: string }[];
  remove?: string[];
  move_existing?: boolean;
}
interface SaveAreaInput {
  family?: string;
  area_id?: string;
  name?: string;
  colour?: (typeof TREE_GROUP_COLORS)[number];
  corners?: { lat: number; lng: number }[];
  place?: string | null;
}

export function registerMapTools(server: McpServer) {
  server.registerTool(
    'get_map',
    {
      title: 'Read the map',
      description:
        `Read the family map: where events took place. Returns totals, up to ${PAGE} places, the outlined areas with what lies inside, and a link. "pin" is manual, geonames, or area (shown in the middle of an area). With person_id: that person's path instead, numbered stops by date with distances. Events of people who may be living are left out.`,
      inputSchema: z.object({
        family: familyArg,
        status: z.enum(['all', 'with_pin', 'without_pin']).optional(),
        place_query: z.string().trim().max(120).optional().describe('Only places containing this text.'),
        person_id: z.string().optional(),
        include_corners: z.boolean().optional(),
        offset: z.number().int().min(0).optional(),
      }),
      annotations: { ...READ_ONLY, openWorldHint: false },
    },
    runTool('get_map', async (input: GetMapInput, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'tree:view');
      const data = await readMap(fam, centralDb);
      const url = new URL('/map', publicOrigin());

      if (input.person_id) {
        await assertNotLiving(fam.db, [input.person_id]);
        const [person] = await maskPersonsById(fam.db, [input.person_id]);
        if (!person) throw new McpToolError(`No person ${input.person_id}. Find the id with search_people.`);
        const path = buildPath(data, input.person_id);
        const textOf = new Map(data.places.map((p) => [p.key, p.text]));
        const event = ({ type, date }: MapEvent) => ({ type, date });
        url.searchParams.set('person', input.person_id);
        return {
          family: fam.familyName,
          person,
          stops: path.steps.map((s) => ({
            number: s.number,
            place: textOf.get(s.placeKey),
            ...(s.pin ? { lat: s.pin.lat, lng: s.pin.lng } : { onMap: false }),
            ...(s.km !== null && { kmFromPrevious: Math.round(s.km) }),
            events: s.events.map(event),
          })),
          undated: path.undated.map((e) => ({ place: textOf.get(e.placeKey), ...event(e) })),
          totalKm: Math.round(path.km),
          url: url.toString(),
        };
      }

      const eventsOf = Map.groupBy(data.events, (e) => e.placeKey);
      const query = input.place_query?.toLocaleLowerCase();
      const matching = data.places.filter(
        (p) =>
          (input.status === 'with_pin' ? p.location : input.status === 'without_pin' ? !p.location : true) &&
          (!query || p.text.toLocaleLowerCase().includes(query)),
      );
      const offset = input.offset ?? 0;
      const placed = data.places.filter((p) => p.location);
      return {
        family: fam.familyName,
        totals: { places: data.places.length, onMap: placed.length, withoutPin: data.places.length - placed.length, events: data.events.length, unconfirmedEvents: data.events.filter((e) => e.unconfirmed).length },
        matching: matching.length,
        places: matching.slice(offset, offset + PAGE).map((p) => presentPlace(p, eventsOf.get(p.key) ?? [], data.areas)),
        ...(matching.length > offset + PAGE && { nextOffset: offset + PAGE }),
        areas: data.areas.map((a) => presentArea(a, data, input.include_corners ?? false)),
        lookupAvailable: isLookupConfigured(),
        url: url.toString(),
      };
    }),
  );

  server.registerTool(
    'look_up_places',
    {
      title: 'Look places up',
      description:
        `Find coordinates for up to ${MAX_LOOKUPS} place texts in GeoNames. Saves nothing. "sure" is the one match without doubt, or null; "candidates" come best first. Village names repeat: choose by district and province, or ask the user.`,
      inputSchema: z.object({
        family: familyArg,
        places: z.array(placeArg).min(1).max(MAX_LOOKUPS),
        language: z.enum(['en', 'ru']).optional().describe('Default: en.'),
      }),
      annotations: { ...READ_ONLY, openWorldHint: true },
    },
    runTool('look_up_places', async (input: { family?: string; places: string[]; language?: 'en' | 'ru' }, { centralDb, caller }) => {
      await openFamily(centralDb, caller, input.family, 'event:edit');
      if (!isLookupConfigured()) {
        throw new McpToolError('Place lookup is not set up on this server (GEONAMES_USERNAME). Find the coordinates another way and pass them to set_map_pins.');
      }
      const present = (c: { externalId: string; name: string; lat: number; lng: number; population: number }) => ({
        geonames_id: c.externalId, name: c.name, lat: c.lat, lng: c.lng, ...(c.population > 0 && { population: c.population }),
      });
      const results: { place: string; sure: unknown; candidates: unknown[] }[] = [];
      for (const place of input.places) {
        try {
          const { sure, candidates } = await lookUpPlace(place, input.language ?? 'en');
          results.push({ place, sure: sure && present(sure), candidates: sure ? [] : candidates.map(present) });
        } catch (err) {
          if (!(err instanceof PlaceLookupError)) throw err;
          const why = {
            limit: 'the GeoNames request limit is used up; try again in an hour',
            not_configured: 'GeoNames refused the server\'s account',
            unavailable: 'GeoNames did not answer; try again later',
          }[err.reason];
          if (results.length === 0) throw new McpToolError(`Lookup failed: ${why}.`);
          return { results, stopped: `Stopped at “${place}”: ${why}.` };
        }
      }
      return { results };
    }),
  );

  server.registerTool(
    'set_map_pins',
    {
      title: 'Set or remove map pins',
      description:
        `Put places on the family map or take pins off, up to ${MAX_PINS} per call. Needs the tree:edit scope and an editor role; only when the user asked for it. One pin serves every event with that place text; events never change. "near" in the answer: pins that may be the same place. For a district, use save_map_area with "place".`,
      inputSchema: z.object({
        family: familyArg,
        pins: z
          .array(z.object({
            place: placeArg.describe('As get_map returns it.'),
            lat,
            lng,
            geonames_id: z.string().trim().min(1).max(40).optional(),
            matched_name: z.string().trim().min(1).max(300).optional(),
          }))
          .max(MAX_PINS)
          .optional(),
        remove: z.array(placeArg).max(MAX_PINS).optional().describe('Place texts.'),
        move_existing: z.boolean().optional().describe('Else nothing is saved when a place has a pin elsewhere.'),
      }),
      annotations: { ...WRITE },
    },
    runTool('set_map_pins', async (input: SetPinsInput, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'event:edit', TREE_EDIT_SCOPE);
      const pins = input.pins ?? [];
      const remove = input.remove ?? [];
      if (pins.length + remove.length === 0) throw new McpToolError('Nothing to do: give pins and/or remove.');

      const inTree = await placesInTree(fam.db);
      const problems = [
        ...[...pins.map((p) => p.place), ...remove].filter((p) => !inTree.has(placeKey(p))).map((p) => `“${p}” is not a place in this tree.`),
        ...pins.filter((p) => remove.some((r) => placeKey(r) === placeKey(p.place))).map((p) => `“${p.place}” is in both pins and remove.`),
        ...pins.filter((p) => Boolean(p.geonames_id) !== Boolean(p.matched_name)).map((p) => `“${p.place}”: give geonames_id and matched_name together.`),
      ];
      if (problems.length > 0) throw new McpToolError(`Nothing was saved. ${problems.join(' ')} get_map lists the places as they are written.`);

      const before = new Map(
        (await fam.db.all<{ key: string; lat: number; lng: number }>(sql`SELECT place_key AS key, latitude AS lat, longitude AS lng FROM place_locations`))
          .map(({ key, ...position }) => [key, position]),
      );
      // get_map leaves out places known only from people who may be living, so Claude can't know of every pin.
      const moves = pins.flatMap((p) => {
        const at = before.get(placeKey(p.place));
        return at && (at.lat !== p.lat || at.lng !== p.lng) ? [`“${p.place}” already has a pin at ${at.lat}, ${at.lng}.`] : [];
      });
      if (moves.length > 0 && !input.move_existing) {
        throw new McpToolError(`Nothing was saved. ${moves.join(' ')} Leave these places out, or ask the user and pass move_existing: true.`);
      }
      for (const p of pins) {
        await savePin(fam.db, inTree.get(placeKey(p.place))!, {
          lat: p.lat, lng: p.lng, source: p.geonames_id ? 'geonames' : 'manual', matchedName: p.matched_name, externalId: p.geonames_id,
        }, caller.userId);
      }
      const removed = remove.filter((p) => before.has(placeKey(p)));
      for (const p of removed) await removePin(fam.db, placeKey(p));
      await logActivity(centralDb, {
        familyId: fam.familyId,
        userId: caller.userId,
        action: 'map_pins_updated',
        entityType: 'map',
        entityId: fam.familyId,
        summary: `Moved pins on the map: ${pins.length} set, ${removed.length} removed`,
        metadata: { placed: pins.length, removed: removed.length, via: 'mcp', tokenId: caller.tokenId },
      });
      const { places } = await readMap(fam, centralDb);
      return {
        set: pins.map((p) => {
          const near = nearbySpots(places, p, [placeKey(p.place)]).map(({ place, metres }) => ({
            place: place.text, metres, lat: place.location!.lat, lng: place.location!.lng,
          }));
          return { place: p.place, lat: p.lat, lng: p.lng, before: before.get(placeKey(p.place)) ?? null, ...(near.length > 0 && { near }) };
        }),
        removed: removed.map((p) => ({ place: p, before: before.get(placeKey(p)) })),
        url: new URL('/map', publicOrigin()).toString(),
      };
    }),
  );

  server.registerTool(
    'save_map_area',
    {
      title: 'Outline an area on the map',
      description:
        'Outline a district, parish or estate on the family map, or change an area by area_id (only the given fields change). Needs the tree:edit scope and an editor role; only when the user asked for it. A new area needs name and corners, in order around the edge; 8 to 30 are enough. With "place" the area stands for that place text and shows its events; null unlinks it.',
      inputSchema: z.object({
        family: familyArg,
        area_id: z.string().min(1).optional().describe('From get_map.'),
        name: z.string().optional(),
        colour: z.enum(TREE_GROUP_COLORS).optional(),
        corners: z.array(z.object({ lat, lng })).max(MAX_CORNERS + 1).optional(),
        place: placeArg.nullable().optional(),
      }),
      annotations: { ...WRITE, idempotentHint: false },
    },
    runTool('save_map_area', async (input: SaveAreaInput, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'event:edit', TREE_EDIT_SCOPE);
      const known = input.area_id ? (await listAreas(fam.db)).find((a) => a.id === input.area_id) : undefined;
      if (input.area_id && !known) throw new McpToolError(`No area ${input.area_id}. get_map lists them.`);
      if (!known && (!input.name || !input.corners)) throw new McpToolError('A new area needs name and corners.');
      const parsed = areaSchema.safeParse({
        name: input.name ?? known?.name,
        color: input.colour ?? known?.color ?? 'moss',
        corners: input.corners?.map((c) => [c.lng, c.lat]) ?? known?.corners,
      });
      if (!parsed.success) throw new McpToolError(`Nothing was saved. ${parsed.error.issues.map((i) => i.message).join(' ')}`);
      let key = known?.placeKey ?? null;
      if (input.place !== undefined) {
        key = input.place === null ? null : placeKey(input.place);
        if (key !== null && !(await placesInTree(fam.db)).has(key)) {
          throw new McpToolError(`Nothing was saved. “${input.place}” is not a place in this tree. get_map lists the places as they are written.`);
        }
      }
      const area = await saveArea(fam.db, { id: input.area_id, ...parsed.data, placeKey: key }, caller.userId);
      if (!area) throw new McpToolError('This area no longer exists.');
      await logActivity(centralDb, {
        familyId: fam.familyId,
        userId: caller.userId,
        action: 'map_area_saved',
        entityType: 'map_area',
        entityId: area.id,
        summary: `Outlined “${area.name}” on the map`,
        metadata: { name: area.name, via: 'mcp', tokenId: caller.tokenId },
      });
      return { ...presentArea(area, await readMap(fam, centralDb), false), url: new URL('/map', publicOrigin()).toString() };
    }),
  );

  server.registerTool(
    'delete_map_area',
    {
      title: 'Remove an area from the map',
      description:
        'Remove an area from the family map. Pins and events stay. Needs the tree:edit scope and an editor role; only when the user asked for it. Returns the outline.',
      inputSchema: z.object({ family: familyArg, area_id: z.string().min(1).describe('From get_map.') }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    runTool('delete_map_area', async (input: { family?: string; area_id: string }, { centralDb, caller }) => {
      const fam = await openFamily(centralDb, caller, input.family, 'event:edit', TREE_EDIT_SCOPE);
      const area = await removeArea(fam.db, input.area_id);
      if (!area) throw new McpToolError(`No area ${input.area_id}. get_map lists them.`);
      await logActivity(centralDb, {
        familyId: fam.familyId,
        userId: caller.userId,
        action: 'map_area_deleted',
        entityType: 'map_area',
        entityId: area.id,
        summary: `Removed the area “${area.name}” from the map`,
        metadata: { name: area.name, via: 'mcp', tokenId: caller.tokenId },
      });
      return { deleted: area.id, name: area.name, colour: area.color, corners: area.corners.map(([x, y]) => ({ lat: y, lng: x })) };
    }),
  );
}
