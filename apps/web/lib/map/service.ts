/** Writes to the map: pins and areas. Used by the page and by the connector. Events never change. */
import { eq, and, ne, sql } from 'drizzle-orm';
import { mapAreas, placeLocations, type FamilyDatabase, type PlaceLocationSource } from '@ancstra/db';
import type { Corner, MapArea } from './areas';
import { placeKey } from './place-key';

export interface PinInput {
  lat: number;
  lng: number;
  source: PlaceLocationSource;
  matchedName?: string | null;
  externalId?: string | null;
}

export async function savePin(db: FamilyDatabase, text: string, pin: PinInput, userId: string) {
  const row = {
    placeText: text,
    latitude: pin.lat,
    longitude: pin.lng,
    source: pin.source,
    matchedName: pin.matchedName ?? null,
    externalId: pin.externalId ?? null,
    createdBy: userId,
    updatedAt: new Date().toISOString(),
  };
  await db
    .insert(placeLocations)
    .values({ placeKey: placeKey(text), ...row })
    .onConflictDoUpdate({ target: placeLocations.placeKey, set: row });
}

export async function removePin(db: FamilyDatabase, key: string) {
  await db.delete(placeLocations).where(eq(placeLocations.placeKey, key));
}

export async function listAreas(db: FamilyDatabase): Promise<MapArea[]> {
  const rows = await db.select().from(mapAreas).orderBy(sql`${mapAreas.name} COLLATE NOCASE`, mapAreas.id).all();
  return rows.map(({ id, name, color, corners, placeKey: key }) => ({
    id, name, color, corners: JSON.parse(corners) as Corner[], placeKey: key,
  }));
}

/** Creates the area, or replaces the one with this id. Null when there is no such area. */
export async function saveArea(
  db: FamilyDatabase,
  { id, ...area }: Omit<MapArea, 'id'> & { id?: string },
  userId: string,
): Promise<MapArea | null> {
  const row = {
    name: area.name,
    color: area.color,
    corners: JSON.stringify(area.corners),
    placeKey: area.placeKey,
    updatedAt: new Date().toISOString(),
  };
  // A place has one area: the latest takes over.
  const release = async (keep: string) => {
    if (!area.placeKey) return;
    await db.update(mapAreas).set({ placeKey: null }).where(and(eq(mapAreas.placeKey, area.placeKey), ne(mapAreas.id, keep)));
  };
  if (id) {
    const known = await db.select({ id: mapAreas.id }).from(mapAreas).where(eq(mapAreas.id, id)).get();
    if (!known) return null;
    await release(id);
    await db.update(mapAreas).set(row).where(eq(mapAreas.id, id));
    return { id, ...area };
  }
  const created = crypto.randomUUID();
  await release(created);
  await db.insert(mapAreas).values({ id: created, ...row, createdBy: userId });
  return { id: created, ...area };
}

/** The area that was removed, or null when there was none. */
export async function removeArea(db: FamilyDatabase, id: string): Promise<MapArea | null> {
  const area = (await listAreas(db)).find((a) => a.id === id) ?? null;
  if (area) await db.delete(mapAreas).where(eq(mapAreas.id, id));
  return area;
}
