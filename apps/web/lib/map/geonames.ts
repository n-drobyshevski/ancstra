/**
 * Place lookup in GeoNames (https://www.geonames.org, CC BY 4.0, results may
 * be stored). Runs on the server only: the account name is in every request.
 * What leaves the app is the settlement's name and the country, never who
 * lived there.
 */
import { z } from 'zod';
import { foldName, parsePlaceText, regionStems, type PlaceQuery } from './place-text';

const ENDPOINT = 'https://secure.geonames.org/searchJSON';
const TIMEOUT_MS = 10_000;
const MAX_CANDIDATES = 8;

export interface PlaceCandidate {
  externalId: string;
  /** "Osinovka, Borisovskiy Rayon, Minsk, Belarus" */
  name: string;
  lat: number;
  lng: number;
  population: number;
}

export type LookupFailure = 'not_configured' | 'limit' | 'unavailable';

export class PlaceLookupError extends Error {
  constructor(readonly reason: LookupFailure, detail?: string) {
    super(`Place lookup failed: ${reason}${detail ? ` (${detail})` : ''}`);
  }
}

export interface LookupResult {
  /** The match, when only one place fits. Otherwise a person has to choose. */
  sure: PlaceCandidate | null;
  /** Best first. */
  candidates: PlaceCandidate[];
}

const text = z.string().nullish().transform((v) => v || '');
const hitSchema = z.object({
  geonameId: z.number(),
  name: z.string(),
  toponymName: text,
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  countryName: text,
  countryCode: text,
  adminName1: text,
  adminName2: text,
  adminName3: text,
  fcode: text,
  population: z.coerce.number().catch(0),
  alternateNames: z.array(z.object({ name: z.string() })).catch([]),
});
export type GeonamesHit = z.infer<typeof hitSchema>;

const answerSchema = z.union([
  z.object({ status: z.object({ value: z.number(), message: z.string().catch('') }) }),
  z.object({ geonames: z.array(z.unknown()) }),
]);

export const isLookupConfigured = () => Boolean(process.env.GEONAMES_USERNAME?.trim());

async function search(params: Record<string, string>): Promise<GeonamesHit[]> {
  const username = process.env.GEONAMES_USERNAME?.trim();
  if (!username) throw new PlaceLookupError('not_configured');
  const query = new URLSearchParams({ featureClass: 'P', style: 'FULL', maxRows: '100', ...params, username });
  let body: unknown;
  try {
    const res = await fetch(`${ENDPOINT}?${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
    body = await res.json();
  } catch {
    // The error text could hold the URL, and with it the account name.
    throw new PlaceLookupError('unavailable');
  }
  const answer = answerSchema.safeParse(body);
  if (!answer.success) throw new PlaceLookupError('unavailable', 'unexpected answer');
  if ('status' in answer.data) {
    const { value } = answer.data.status;
    // https://www.geonames.org/export/webservice-exception.html
    if (value === 15) return [];
    if (value === 10) throw new PlaceLookupError('not_configured', 'GeoNames refused the account');
    if (value >= 18 && value <= 20) throw new PlaceLookupError('limit');
    throw new PlaceLookupError('unavailable', `code ${value}`);
  }
  return answer.data.geonames.flatMap((hit) => {
    const parsed = hitSchema.safeParse(hit);
    return parsed.success ? [parsed.data] : [];
  });
}

const toCandidate = (hit: GeonamesHit): PlaceCandidate => ({
  externalId: String(hit.geonameId),
  name: [hit.name, hit.adminName2, hit.adminName1, hit.countryName].filter((part, i, all) => part && all.indexOf(part) === i).join(', '),
  lat: hit.lat,
  lng: hit.lng,
  population: hit.population,
});

/** About 3 km. GeoNames often lists a village twice under two spellings. */
const NEAR_DEGREES = 0.03;
/** From here on, a bare name means the big city: "Минск" isn't the village in Kemerovo Oblast. */
const CITY_POPULATION = 50_000;

/**
 * Orders the hits and says whether one of them is certain. It is when the name
 * matches exactly and either nothing else has the name, or the regions in the
 * text single it out, or it is a city beside which its namesakes are tiny.
 * `certainAllowed` is false when the search had to drop part of the text.
 */
export function rankHits(query: PlaceQuery, hits: GeonamesHit[], certainAllowed = true): LookupResult {
  const wanted = foldName(query.settlement ?? '');
  const scored = hits
    // A quarter of a town would compete with the town.
    .filter((h) => h.fcode !== 'PPLX')
    .map((hit) => {
      const exact = [hit.name, hit.toponymName, ...hit.alternateNames.map((a) => a.name)].some((n) => foldName(n) === wanted);
      const stems = new Set(regionStems([hit.adminName1, hit.adminName2, hit.adminName3].join(' ')));
      return { hit, exact, regions: query.regions.filter((r) => stems.has(r)).length };
    })
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.regions - a.regions || b.hit.population - a.hit.population);

  const distinct: typeof scored = [];
  for (const s of scored) {
    const twin = distinct.some(
      (d) => Math.abs(d.hit.lat - s.hit.lat) < NEAR_DEGREES && Math.abs(d.hit.lng - s.hit.lng) < NEAR_DEGREES * 2,
    );
    if (!twin) distinct.push(s);
  }

  const exact = distinct.filter((s) => s.exact);
  const [best, next] = exact;
  let sure = false;
  if (best && certainAllowed) {
    if (query.regions.length > 0 && best.regions > 0) sure = !next || next.regions < best.regions;
    // Regions that match nothing mean a border has moved or this is another place.
    else if (query.regions.length > 0) sure = false;
    else sure = !next || (best.hit.population >= CITY_POPULATION && best.hit.population >= next.hit.population * 10);
  }
  return {
    sure: sure && best ? toCandidate(best.hit) : null,
    candidates: distinct.slice(0, MAX_CANDIDATES).map((s) => toCandidate(s.hit)),
  };
}

/** Looks a place text up. One to three requests; most places need one. */
export async function lookUpPlace(placeText: string, locale: string): Promise<LookupResult> {
  const query = parsePlaceText(placeText);
  if (!query.settlement) return { sure: null, candidates: [] };
  const name = query.settlement;
  const lang = { lang: locale };
  const country: Record<string, string> = query.country ? { country: query.country } : {};

  const inCountry = await search({ name_equals: name, ...country, ...lang });
  if (inCountry.length > 0) return rankHits(query, inCountry);
  // "Вильна, Россия" was true once: try the name everywhere, but let a person decide.
  if (query.country) {
    const anywhere = await search({ name_equals: name, ...lang });
    if (anywhere.length > 0) return rankHits(query, anywhere, false);
  }
  return rankHits(query, await search({ name, fuzzy: '0.8', ...country, ...lang }), false);
}
