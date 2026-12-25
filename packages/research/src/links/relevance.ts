import type { ResearchLink, ResearchLinkRegion } from './types';

/**
 * Place-name stems per catalogue region, lower case. A stem matches at the
 * start of a word, so "minsk" also finds "Minsk Governorate" and "Минской".
 * Deliberately short: only places and country names whose region is not in doubt.
 */
const REGION_STEMS: Array<[ResearchLinkRegion, string[]]> = [
  ['by-lt', [
    'belarus', 'belorus', 'białoru', 'беларус', 'белорус', 'lithuania', 'litva', 'litwa', 'литв', 'литов',
    'minsk', 'мінск', 'минск', 'grodno', 'hrodna', 'гродн', 'vitebsk', 'viciebsk', 'витебск', 'mogilev', 'mahilyow', 'могил',
    'brest', 'брест', 'gomel', 'homel', 'гомел', 'vilnius', 'vilna', 'wilno', 'вильн', 'вільн', 'kaunas', 'kovno', 'ковн',
    'slutsk', 'слуцк', 'pinsk', 'пинск', 'novogrudok', 'nowogródek', 'новогрудок',
  ]],
  ['ru-ua', [
    'russian federation', 'россия', 'ukrain', 'україн', 'украин', 'kyiv', 'kiev', 'киев', 'київ', 'kharkiv', 'kharkov', 'харьков', 'харків',
    'odessa', 'odesa', 'одесс', 'moscow', 'moskva', 'москв', 'petersburg', 'петербург', 'volhynia', 'volyn', 'волын', 'podolia', 'подол',
    'poltava', 'полтав', 'chernigov', 'chernihiv', 'чернигов', 'чернігів', 'zhitomir', 'zhytomyr', 'житомир', 'lviv', 'lvov', 'lemberg', 'львов', 'львів',
  ]],
  ['pl', [
    'poland', 'polska', 'polen', 'польш', 'warsaw', 'warszawa', 'варшав', 'krakow', 'kraków', 'cracow', 'краков', 'lublin', 'люблин',
    'poznan', 'poznań', 'posen', 'познан', 'łódź', 'lodz', 'gdansk', 'gdańsk', 'danzig', 'wroclaw', 'wrocław', 'breslau', 'silesia', 'śląsk',
    'mazovia', 'mazowsz', 'podlasie', 'kielce', 'radom', 'białystok', 'bialystok',
  ]],
];

function foldPlace(text: string): string {
  return text.toLowerCase().replace(/ё/g, 'е');
}

/**
 * Catalogue regions a list of place texts points to, in a stable order
 * (by-lt, ru-ua, pl). Empty when no place is recognised.
 */
export function regionsForPlaces(places: Array<string | null | undefined>): ResearchLinkRegion[] {
  const text = places.filter((p): p is string => !!p).map(foldPlace);
  if (text.length === 0) return [];
  const found: ResearchLinkRegion[] = [];
  for (const [region, stems] of REGION_STEMS) {
    const hit = stems.some((stem) => text.some((t) => new RegExp(`(?<![\\p{L}\\p{N}])${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u').test(t)));
    if (hit) found.push(region);
  }
  return found;
}

/** Host of a URL without a leading "www.", or '' when it is not a URL. */
export function hostOf(url: string | null | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).host.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Host of a catalogue entry's home page. */
export function linkHost(link: Pick<ResearchLink, 'homeUrl'>): string {
  return hostOf(link.homeUrl);
}

export type LinkRelevance = 'region match' | 'region and period match';

/**
 * Whether a catalogue entry is worth trying for a person. `regions` are the
 * regions the person's places point to (global entries always apply);
 * `years` is the span of years in the person's life, if any is known.
 * An entry with a stated period must overlap it; one without matches by
 * region only. Web-search entries are not catalogue sources and never apply.
 */
export function linkRelevance(
  link: ResearchLink,
  regions: ResearchLinkRegion[],
  years?: { from: number; to: number },
): LinkRelevance | null {
  if (link.region === 'web') return null;
  if (link.region !== 'global' && !regions.includes(link.region)) return null;
  if (!link.period) return 'region match';
  if (!years) return 'region match';
  const from = link.period.from ?? -Infinity;
  const to = link.period.to ?? Infinity;
  if (years.to < from || years.from > to) return null;
  return 'region and period match';
}
