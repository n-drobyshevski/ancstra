/** What the map page shows, read from the family DB. */
import { sql } from 'drizzle-orm';
import { isPresumablyLiving } from '@ancstra/auth';
import { unlinkedUnconfirmedIds, type FamilyDatabase, type PlaceLocationSource } from '@ancstra/db';
import { areaCenter, type MapArea } from './areas';
import { placeKey } from './place-key';
import { listAreas, listSurnameSets } from './service';
import { surnameKey, type SurnameSets } from './surnames';

export interface MapEvent {
  id: string;
  type: string;
  /** As written in the tree. */
  date: string | null;
  /** YYYYMMDD, with zeros for what isn't known. */
  dateSort: number | null;
  placeKey: string;
  /** One person, or the couple for a marriage or divorce. */
  personIds: string[];
  /** None of its people is shown to belong to the family yet (ADR-024). */
  unconfirmed: boolean;
}

export interface MapPlace {
  key: string;
  /** The commonest spelling. */
  text: string;
  events: number;
  location: PlaceLocation | null;
}

export interface PlaceLocation {
  lat: number;
  lng: number;
  /** `area`: no pin of its own, shown in the middle of the area that stands for it. */
  source: PlaceLocationSource | 'area';
  /** The gazetteer's name, or the area's. */
  matchedName: string | null;
  externalId: string | null;
}

export interface MapPerson {
  name: string;
  surname: string;
}

export interface MapData {
  events: MapEvent[];
  /** Places on the map and places still without a pin, most events first. */
  places: MapPlace[];
  /** By person id: everyone the reader may see by name, with or without events. */
  people: Record<string, MapPerson>;
  /** By child: father (or first parent) and mother (or second parent). */
  parents: Record<string, [string | null, string | null]>;
  areas: MapArea[];
  /** Spellings joined as one surname, for the people above. */
  surnameSets: SurnameSets;
}

interface EventRow {
  id: string;
  type: string;
  date: string | null;
  dateSort: number | null;
  place: string;
  personId: string | null;
  partner1: string | null;
  partner2: string | null;
}

interface PersonRow {
  id: string;
  given: string | null;
  surname: string | null;
  sex: string;
  isLiving: number;
  livingSource: string | null;
  unconfirmed: number;
  birth: number | null;
  death: number | null;
}

/**
 * `hideLivingAfterYears`: leave out every event of someone who may be living,
 * counting years since birth. Set for viewers, who don't get events of living
 * people (ADR-009). A wedding with one living partner is left out as well.
 *
 * Unconfirmed people whom nothing links to the family are left out for
 * everyone, as on the tree (ADR-024).
 */
export async function loadMapData(db: FamilyDatabase, options: { hideLivingAfterYears: number | null }): Promise<MapData> {
  const [events, persons, locations, unlinked, areas, births, joined] = await Promise.all([
    db.all<EventRow>(sql`
      SELECT e.id AS id, e.event_type AS type, e.date_original AS date, e.date_sort AS dateSort, e.place_text AS place,
             e.person_id AS personId, f.partner1_id AS partner1, f.partner2_id AS partner2
        FROM events e LEFT JOIN families f ON f.id = e.family_id AND f.deleted_at IS NULL
       WHERE e.place_text IS NOT NULL AND TRIM(e.place_text) <> ''
       ORDER BY e.date_sort, e.id`),
    db.all<PersonRow>(sql`
      SELECT p.id AS id, n.given_name AS given, n.surname AS surname, p.sex AS sex,
             p.is_living AS isLiving, p.living_source AS livingSource, p.unconfirmed AS unconfirmed,
             (SELECT MAX(e.date_sort) FROM events e WHERE e.person_id = p.id AND e.event_type = 'birth') AS birth,
             (SELECT MAX(e.date_sort) FROM events e WHERE e.person_id = p.id AND e.event_type = 'death') AS death
        FROM persons p LEFT JOIN person_names n ON n.person_id = p.id AND n.is_primary = 1
       WHERE p.deleted_at IS NULL AND p.ruled_out_at IS NULL`),
    db.all<{ key: string } & PlaceLocation>(sql`
      SELECT place_key AS key, latitude AS lat, longitude AS lng, source, matched_name AS matchedName, external_id AS externalId
        FROM place_locations`),
    unlinkedUnconfirmedIds(db),
    listAreas(db),
    db.all<{ child: string; partner1: string | null; partner2: string | null }>(sql`
      SELECT c.person_id AS child, f.partner1_id AS partner1, f.partner2_id AS partner2
        FROM children c JOIN families f ON f.id = c.family_id AND f.deleted_at IS NULL
       ORDER BY c.created_at, c.id`),
    listSurnameSets(db),
  ]);

  const shown = new Map(persons.filter((p) => !unlinked.has(p.id)).map((p) => [p.id, p]));
  const hidden = (p: PersonRow) =>
    options.hideLivingAfterYears !== null &&
    isPresumablyLiving(
      { isLiving: Boolean(p.isLiving), livingSource: p.livingSource, birthDateSort: p.birth ?? undefined, deathDateSort: p.death ?? undefined },
      options.hideLivingAfterYears,
    );

  const spellings = new Map<string, Map<string, number>>();
  const out: MapEvent[] = [];
  for (const e of events) {
    const key = placeKey(e.place);
    if (!key) continue;
    const involved = [...new Set([e.personId, e.partner1, e.partner2])].flatMap((id) => {
      const person = id ? shown.get(id) : undefined;
      return person ? [person] : [];
    });
    if (involved.length === 0 || involved.some(hidden)) continue;
    const text = e.place.replace(/\s+/g, ' ').trim();
    const counts = spellings.get(key) ?? new Map<string, number>();
    counts.set(text, (counts.get(text) ?? 0) + 1);
    spellings.set(key, counts);
    out.push({
      id: e.id, type: e.type, date: e.date, dateSort: e.dateSort, placeKey: key,
      personIds: involved.map((p) => p.id),
      unconfirmed: involved.every((p) => p.unconfirmed),
    });
  }

  const people: Record<string, MapPerson> = {};
  for (const p of shown.values()) {
    if (!hidden(p)) people[p.id] = { name: [p.given, p.surname].filter(Boolean).join(' '), surname: p.surname?.trim() ?? '' };
  }
  const parents: MapData['parents'] = {};
  for (const { child, partner1, partner2 } of births) {
    // Someone with two sets of parents: the set that was entered first.
    if (!shown.has(child) || parents[child]) continue;
    const a = shown.get(partner1 ?? '');
    const b = shown.get(partner2 ?? '');
    const swapped = (a?.sex === 'F' && b?.sex !== 'F') || (b?.sex === 'M' && a?.sex !== 'M');
    const [father, mother] = swapped ? [b, a] : [a, b];
    if (father || mother) parents[child] = [father?.id ?? null, mother?.id ?? null];
  }

  const seen = new Set(Object.values(people).map((p) => surnameKey(p.surname)));

  const located = new Map<string, PlaceLocation>(
    areas.flatMap((a) =>
      a.placeKey ? [[a.placeKey, { ...areaCenter(a.corners), source: 'area', matchedName: a.name, externalId: null }] as const] : [],
    ),
  );
  for (const { key, ...location } of locations) located.set(key, location);
  const places = [...spellings].map(([key, counts]): MapPlace => {
    const byCount = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return { key, text: byCount[0]![0], events: byCount.reduce((n, [, c]) => n + c, 0), location: located.get(key) ?? null };
  });
  places.sort((a, b) => b.events - a.events || a.text.localeCompare(b.text));
  return {
    events: out,
    places,
    people,
    parents,
    // A place this reader doesn't get is left unnamed.
    areas: areas.map((a) => ({ ...a, placeKey: a.placeKey && spellings.has(a.placeKey) ? a.placeKey : null })),
    surnameSets: Object.fromEntries(Object.entries(joined).filter(([key]) => seen.has(key))),
  };
}
