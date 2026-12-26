/** Turns the map's events into what is drawn: pins, and one person's path. */
import type { MapData, MapEvent, MapPlace } from './map-data';

export const EVENT_GROUPS = ['birth', 'marriage', 'death', 'residence', 'other'] as const;
export type EventGroup = (typeof EVENT_GROUPS)[number];

const GROUP_OF: Record<string, EventGroup> = {
  birth: 'birth', baptism: 'birth', christening: 'birth',
  marriage: 'marriage', divorce: 'marriage', engagement: 'marriage',
  death: 'death', burial: 'death', cremation: 'death',
  residence: 'residence', census: 'residence', immigration: 'residence', emigration: 'residence',
};
export const eventGroup = (type: string): EventGroup => GROUP_OF[type] ?? 'other';

export const eventYear = (e: Pick<MapEvent, 'dateSort'>): number | null =>
  e.dateSort && e.dateSort > 0 ? Math.floor(e.dateSort / 10000) : null;

export function yearBounds(events: readonly MapEvent[]): { min: number; max: number } | null {
  let min = Infinity;
  let max = -Infinity;
  for (const e of events) {
    const year = eventYear(e);
    if (year === null) continue;
    min = Math.min(min, year);
    max = Math.max(max, year);
  }
  return min <= max ? { min, max } : null;
}

export interface MapFilter {
  /** Empty means all. */
  groups: readonly EventGroup[];
  from: number | null;
  to: number | null;
}

/** Events without a year drop out as soon as a year limit is set. */
export function filterEvents(events: readonly MapEvent[], { groups, from, to }: MapFilter): MapEvent[] {
  return events.filter((e) => {
    if (groups.length > 0 && !groups.includes(eventGroup(e.type))) return false;
    if (from === null && to === null) return true;
    const year = eventYear(e);
    return year !== null && (from === null || year >= from) && (to === null || year <= to);
  });
}

export interface Pin {
  id: string;
  lat: number;
  lng: number;
  /** The spelling most events use. */
  title: string;
  /** Several spellings can lead to one spot. */
  places: MapPlace[];
  events: MapEvent[];
  /** What the pin says: the number of events, or the steps of a path. */
  label: string;
}

/** About 100 m: places this close are the same pin, or they could never be told apart by zooming in. */
export const spotId = (l: { lat: number; lng: number }) => `${l.lat.toFixed(3)},${l.lng.toFixed(3)}`;

/** One pin for each spot that has events, most events first. */
export function buildPins(places: readonly MapPlace[], events: readonly MapEvent[]): Pin[] {
  const byKey = new Map(places.map((p) => [p.key, p]));
  const pins = new Map<string, Pin>();
  for (const e of events) {
    const place = byKey.get(e.placeKey);
    if (!place?.location) continue;
    const id = spotId(place.location);
    let pin = pins.get(id);
    if (!pin) {
      pin = { id, lat: place.location.lat, lng: place.location.lng, title: place.text, places: [], events: [], label: '' };
      pins.set(id, pin);
    }
    pin.events.push(e);
    if (!pin.places.includes(place)) pin.places.push(place);
  }
  const out = [...pins.values()];
  for (const pin of out) {
    // `places` come most used first, so the first one listed there names the pin.
    pin.places.sort((a, b) => places.indexOf(a) - places.indexOf(b));
    pin.title = pin.places[0]!.text;
    pin.label = String(pin.events.length);
  }
  return out.sort((a, b) => b.events.length - a.events.length || a.title.localeCompare(b.title));
}

/** A person's events in the order they were lived. Undated ones: birth first, death last, the rest left out of the path. */
export function lifeEvents(events: readonly MapEvent[], personId: string): { dated: MapEvent[]; undated: MapEvent[] } {
  const mine = events.filter((e) => e.personIds.includes(personId));
  const undated = mine.filter((e) => eventYear(e) === null);
  const lived = mine.filter((e) => eventYear(e) !== null).sort((a, b) => a.dateSort! - b.dateSort!);
  return {
    dated: [
      ...undated.filter((e) => eventGroup(e.type) === 'birth'),
      ...lived,
      ...undated.filter((e) => eventGroup(e.type) === 'death'),
    ],
    undated: undated.filter((e) => !['birth', 'death'].includes(eventGroup(e.type))),
  };
}

export interface PersonPath {
  pins: Pin[];
  /** [lng, lat] of each stop; staying in one place is one stop. */
  line: [number, number][];
}

/** The pins of one person, numbered by the order of their stops, and the line between them. */
export function buildPath(data: Pick<MapData, 'places' | 'events'>, personId: string): PersonPath {
  const { dated, undated } = lifeEvents(data.events, personId);
  const pins = buildPins(data.places, [...dated, ...undated]);
  const pinOf = new Map(pins.flatMap((pin) => pin.events.map((e) => [e.id, pin] as const)));
  const stops: Pin[] = [];
  for (const e of dated) {
    const pin = pinOf.get(e.id);
    if (pin && pin !== stops[stops.length - 1]) stops.push(pin);
  }
  for (const pin of pins) {
    pin.label = stops.flatMap((s, i) => (s === pin ? [i + 1] : [])).join('·');
  }
  return { pins, line: stops.length > 1 ? stops.map((p) => [p.lng, p.lat]) : [] };
}
