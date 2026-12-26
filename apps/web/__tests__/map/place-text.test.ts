import { describe, it, expect } from 'vitest';
import { placeKey } from '@/lib/map/place-key';
import { parsePlaceText, splitPlaceText } from '@/lib/map/place-text';
import { parseCoordinates } from '@/lib/map/coordinates';

describe('placeKey', () => {
  it('ignores case, ё and spacing', () => {
    expect(placeKey('  Берёзовка ,Минская  губ. ')).toBe(placeKey('березовка, минская губ'));
  });
  it('keeps differently detailed places apart', () => {
    expect(placeKey('Minsk')).not.toBe(placeKey('Minsk, Belarus'));
  });
  it('is empty for text that names nothing', () => {
    expect(placeKey(' , . ')).toBe('');
  });
});

describe('parsePlaceText', () => {
  it.each([
    ['г. Минск, Беларусь', 'Минск', 'BY'],
    ['Minsk, Belarus', 'Minsk', 'BY'],
    ['д. Осиновка, Борисовский уезд, Минская губерния', 'Осиновка', null],
    // A state that is gone can't say which of today's countries it is.
    ['Витебск, Российская империя', 'Витебск', null],
    ['St. Petersburg', 'St. Petersburg', null],
    ['Минская губерния', null, null],
    // Alone, it names no spot, and "Georgia" could be either one.
    ['Беларусь', null, null],
  ])('%s', (text, settlement, country) => {
    expect(parsePlaceText(text)).toMatchObject({ settlement, country });
  });

  it('drops the street and house, which must not leave the app', () => {
    const parsed = parsePlaceText('ул. Ленина 5, Минск');
    expect(parsed.settlement).toBe('Минск');
    expect(JSON.stringify(parsed)).not.toMatch(/ленин/i);
  });

  it('keeps regions to tell namesakes apart', () => {
    expect(parsePlaceText('Осиновка, Минская губерния').regions).toHaveLength(1);
  });
});

describe('parseCoordinates', () => {
  it('reads latitude first, with a comma, a semicolon or a space', () => {
    for (const text of ['53.9023, 27.5619', '53.9023;27.5619', ' 53.9023 27.5619 ']) {
      expect(parseCoordinates(text)).toEqual({ lat: 53.9023, lng: 27.5619 });
    }
    expect(parseCoordinates('-33.9, -151')).toEqual({ lat: -33.9, lng: -151 });
  });
  it.each(['', '53.9', '91, 10', '10, 181', 'Minsk', '53,9023 27,5619'])('refuses "%s"', (text) => {
    expect(parseCoordinates(text)).toBeNull();
  });
});

describe('splitPlaceText', () => {
  it.each([
    ['д. Осиновка, Борисовский уезд, Минская губерния', 'Осиновка', 'Борисовский уезд, Минская губерния'],
    ['Minsk, Belarus', 'Minsk', 'Belarus'],
    ['Минск', 'Минск', ''],
  ])('splits %s', (text, name, rest) => expect(splitPlaceText(text)).toEqual({ name, rest }));
  it('keeps a text whole when it names no settlement', () => {
    expect(splitPlaceText('Минская губерния')).toEqual({ name: 'Минская губерния', rest: '' });
  });
});
