import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { lookUpPlace } from '@/lib/map/geonames';

const hit = (geonameId: number, name: string, lat: number, lng: number, extra: Record<string, unknown> = {}) => ({
  geonameId, name, toponymName: name, lat: String(lat), lng: String(lng), countryName: 'Belarus', countryCode: 'BY',
  adminName1: '', adminName2: '', fcode: 'PPL', population: 0, ...extra,
});
const fetchMock = vi.fn();
const answers = (...bodies: unknown[]) => {
  for (const body of bodies) fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body)));
};
const sent = (call = 0) => new URL(String(fetchMock.mock.calls[call]![0]));

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('GEONAMES_USERNAME', 'someone');
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('lookUpPlace', () => {
  it('sends the settlement and the country, nothing else from the text', async () => {
    answers({ geonames: [hit(1, 'Минск', 53.9, 27.56)] });
    await lookUpPlace('ул. Ленина 5, Минск, Беларусь', 'ru');
    expect(sent().host).toBe('secure.geonames.org');
    expect(sent().searchParams.get('name_equals')).toBe('Минск');
    expect(sent().searchParams.get('country')).toBe('BY');
    expect(decodeURIComponent(sent().search)).not.toMatch(/ленин/i);
  });

  it('asks nothing for a text without a settlement', async () => {
    expect(await lookUpPlace('Минская губерния', 'ru')).toEqual({ sure: null, candidates: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is sure of a single match and of a city among tiny namesakes', async () => {
    answers({ geonames: [hit(1, 'Осиновка', 54, 28)] });
    expect((await lookUpPlace('Осиновка', 'ru')).sure?.externalId).toBe('1');
    answers({ geonames: [hit(2, 'Минск', 55.9, 86.2, { population: 40 }), hit(3, 'Минск', 53.9, 27.56, { population: 1_742_124 })] });
    expect((await lookUpPlace('Минск', 'ru')).sure?.externalId).toBe('3');
  });

  it('leaves villages with one name to a person, and decides by region when the text has one', async () => {
    const two = {
      geonames: [
        hit(1, 'Осиновка', 54, 28, { adminName1: 'Минская область' }),
        hit(2, 'Осиновка', 55, 30, { adminName1: 'Витебская область' }),
      ],
    };
    answers(two, two);
    expect(await lookUpPlace('Осиновка', 'ru')).toMatchObject({ sure: null, candidates: [{ externalId: '1' }, { externalId: '2' }] });
    expect((await lookUpPlace('Осиновка, Витебская губерния', 'ru')).sure?.externalId).toBe('2');
  });

  it('is never sure when it had to look outside the country in the text', async () => {
    answers({ geonames: [] }, { geonames: [hit(5, 'Вильна', 54.7, 25.3, { population: 600_000 })] });
    const result = await lookUpPlace('Вильна, Россия', 'ru');
    expect(result.sure).toBeNull();
    expect(result.candidates).toHaveLength(1);
    expect(sent(1).searchParams.has('country')).toBe(false);
  });

  it.each([
    [10, 'not_configured'], [18, 'limit'], [19, 'limit'], [20, 'limit'], [13, 'unavailable'],
  ])('GeoNames code %i → %s', async (value, reason) => {
    answers({ status: { value, message: 'x' } });
    await expect(lookUpPlace('Минск', 'ru')).rejects.toMatchObject({ reason });
  });

  it('keeps the account name out of errors', async () => {
    fetchMock.mockRejectedValueOnce(new Error('failed: https://secure.geonames.org/?username=someone'));
    const err = await lookUpPlace('Минск', 'ru').catch((e: unknown) => e);
    expect(err).toMatchObject({ reason: 'unavailable' });
    expect(JSON.stringify(err, Object.getOwnPropertyNames(err))).not.toContain('someone');
  });

  it('does not call out without an account', async () => {
    vi.stubEnv('GEONAMES_USERNAME', '');
    await expect(lookUpPlace('Минск', 'ru')).rejects.toMatchObject({ reason: 'not_configured' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
