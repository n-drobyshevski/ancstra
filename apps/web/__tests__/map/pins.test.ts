import { describe, it, expect } from 'vitest';
import type { MapEvent, MapPlace } from '@/lib/map/map-data';
import { buildPath, buildPins, filterEvents, lifeEvents, nearbySpots, yearBounds } from '@/lib/map/pins';

const event = (id: string, type: string, dateSort: number | null, placeKey: string, personIds = ['anna']): MapEvent =>
  ({ id, type, date: null, dateSort, placeKey, personIds, unconfirmed: false });
const place = (key: string, at: [number, number] | null, events = 1): MapPlace => ({
  key, text: key, events,
  location: at && { lat: at[0], lng: at[1], source: 'manual', matchedName: null, externalId: null },
});
const all = { groups: [], from: null, to: null };

describe('buildPins', () => {
  it('leaves out places without a pin and merges spellings of one spot', () => {
    const places = [place('minsk', [53.9, 27.56], 2), place('mensk', [53.90001, 27.56001]), place('osinovka', null)];
    const events = [
      event('1', 'birth', 18900312, 'mensk'), event('2', 'death', 19500000, 'minsk'),
      event('3', 'census', 19100000, 'minsk'), event('4', 'birth', 18700000, 'osinovka'),
    ];
    const pins = buildPins(places, events);
    expect(pins).toHaveLength(1);
    expect(pins[0]).toMatchObject({ title: 'minsk', label: '3' });
    expect(pins[0]!.places.map((p) => p.key)).toEqual(['minsk', 'mensk']);
  });
});

describe('nearbySpots', () => {
  const places = [
    place('here', [54, 27]), place('same spot', [54.0001, 27]), place('far', [54.02, 27]),
    place('close', [54.008, 27]), place('closer', [54.003, 27]), place('closer, other spelling', [54.003, 27]), place('no pin', null),
  ];
  it('names each spot within a kilometre once, the nearest first', () => {
    expect(nearbySpots(places, { lat: 54, lng: 27 }, ['here']).map((s) => [s.place.key, s.metres])).toEqual([['closer', 330], ['close', 890]]);
  });
  it('leaves out the middle of an area, which is no pin', () => {
    const area = { ...place('district', [54.003, 27]), location: { lat: 54.003, lng: 27, source: 'area' as const, matchedName: 'District', externalId: null } };
    expect(nearbySpots([area], { lat: 54, lng: 27 }, [])).toEqual([]);
  });
});

describe('filterEvents', () => {
  const events = [event('b', 'baptism', 18900000, 'x'), event('d', 'burial', 19500000, 'x'), event('u', 'birth', null, 'x')];
  it('groups related types', () => {
    expect(filterEvents(events, { ...all, groups: ['birth'] }).map((e) => e.id)).toEqual(['b', 'u']);
  });
  it('hides undated events only once a year limit is set', () => {
    expect(filterEvents(events, all)).toHaveLength(3);
    expect(filterEvents(events, { ...all, from: 1890, to: 1890 }).map((e) => e.id)).toEqual(['b']);
  });
  it('takes year bounds from dated events alone', () => {
    expect(yearBounds(events)).toEqual({ min: 1890, max: 1950 });
    expect(yearBounds([events[2]!])).toBeNull();
  });
});

describe('a person’s path', () => {
  const places = [place('minsk', [53.9, 27.56]), place('riga', [56.95, 24.1]), place('lost', null)];
  const events = [
    event('death', 'death', null, 'minsk'),
    event('home', 'residence', 19200000, 'riga'),
    event('job', 'occupation', 19210000, 'riga'),
    event('birth', 'birth', 18900000, 'minsk'),
    event('village', 'residence', 19000000, 'lost'),
    event('military', 'military', null, 'riga'),
    event('other', 'birth', 19000000, 'riga', ['boris']),
  ];
  it('orders by date, with an undated death last and other undated events apart', () => {
    const { dated, undated } = lifeEvents(events, 'anna');
    expect(dated.map((e) => e.id)).toEqual(['birth', 'village', 'home', 'job', 'death']);
    expect(undated.map((e) => e.id)).toEqual(['military']);
  });
  it('numbers stops, not events, and gives a place visited twice both numbers', () => {
    const { pins, line } = buildPath({ places, events }, 'anna');
    expect(Object.fromEntries(pins.map((p) => [p.title, p.label]))).toEqual({ minsk: '1, 3', riga: '2' });
    expect(line).toEqual([[27.56, 53.9], [24.1, 56.95], [27.56, 53.9]]);
  });
  it('lists each stay with the distance from the one before', () => {
    const { steps, undated, km } = buildPath({ places, events }, 'anna');
    expect(steps.map((s) => [s.number, s.placeKey, s.events.length])).toEqual([[1, 'minsk', 1], [null, 'lost', 1], [2, 'riga', 2], [3, 'minsk', 1]]);
    expect(steps.map((s) => s.km && Math.round(s.km / 10) * 10)).toEqual([null, null, 400, 400]);
    expect(Math.round(km / 10) * 10).toBe(810);
    expect(undated.map((e) => e.id)).toEqual(['military']);
  });
  it('draws no line for a single stop', () => {
    expect(buildPath({ places, events }, 'boris').line).toEqual([]);
  });
});
