/**
 * Reads a place as people write it in a family tree ("д. Осиновка, Борисовский
 * уезд, Минская губерния" or "Springfield, Sangamon, Illinois, USA") and picks
 * out what a gazetteer can look up: the settlement and the country. The regions
 * only help to choose between places with the same name.
 */

export interface PlaceQuery {
  /** Null when the text names only a region or a country. */
  settlement: string | null;
  /** ISO 3166-1 alpha-2, for a country that exists today. */
  country: string | null;
  /** Folded stems of the regions: "Борисовский уезд" gives "борисов". */
  regions: string[];
}

const fold = (s: string) => s.toLowerCase().replaceAll('ё', 'е').replace(/[’'`ʹ]/g, '').replace(/\s+/g, ' ').trim();

/** For comparing a settlement's name with a gazetteer's. */
export const foldName = (s: string) => fold(s).normalize('NFD').replace(/(?<=[a-z])\p{M}+/gu, '').normalize('NFC');

const NAME_LOCALES = ['en', 'ru', 'be', 'uk', 'pl', 'lt', 'de', 'fr'];

const COUNTRY_ALIASES: Record<string, string> = {
  usa: 'US', 'u.s.a.': 'US', us: 'US', 'u.s.': 'US', 'united states of america': 'US', сша: 'US',
  uk: 'GB', england: 'GB', scotland: 'GB', wales: 'GB', 'great britain': 'GB', англия: 'GB', великобритания: 'GB',
  белоруссия: 'BY', бсср: 'BY', 'белорусская сср': 'BY', 'republic of belarus': 'BY', 'республика беларусь': 'BY',
  рф: 'RU', рсфср: 'RU', 'российская федерация': 'RU', 'russian federation': 'RU',
  усср: 'UA', 'украинская сср': 'UA', 'литовская сср': 'LT', 'латвийская сср': 'LV', 'казахская сср': 'KZ',
  'czech republic': 'CZ', чехия: 'CZ', holland: 'NL', голландия: 'NL', молдавия: 'MD', turkey: 'TR', турция: 'TR',
};

let countryCodes: Map<string, string> | null = null;
function countryCode(name: string): string | null {
  if (!countryCodes) {
    countryCodes = new Map();
    for (const locale of NAME_LOCALES) {
      const names = new Intl.DisplayNames([locale], { type: 'region', fallback: 'none' });
      for (let i = 0; i < 26 * 26; i++) {
        const code = String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26));
        const label = names.of(code);
        // EU, UN and the like have names too, but no gazetteer entries.
        if (label && !NOT_COUNTRIES.has(code)) countryCodes.set(fold(label), code);
      }
    }
    for (const [label, code] of Object.entries(COUNTRY_ALIASES)) countryCodes.set(label, code);
  }
  return countryCodes.get(name) ?? null;
}
// Retired codes repeat the name of a country that exists; the rest aren't countries.
const NOT_COUNTRIES = new Set([
  'EU', 'EZ', 'UN', 'QO', 'XA', 'XB', 'ZZ', 'SU', 'DD', 'YU', 'CS', 'TP', 'ZR', 'BU', 'FX', 'VD', 'YD', 'NT', 'DY', 'HV', 'NH', 'RH', 'AN', 'UK',
]);

/** States that are gone. Their borders cross today's, so they say nothing a gazetteer can use. */
const FORMER_STATES = new Set([
  'ussr', 'ussr (soviet union)', 'soviet union', 'ссср', 'советский союз', 'russian empire', 'российская империя', 'imperial russia',
  'austria-hungary', 'austro-hungarian empire', 'австро-венгрия', 'ottoman empire', 'османская империя', 'prussia', 'пруссия', 'preußen',
  'kingdom of poland', 'congress poland', 'царство польское', 'polish-lithuanian commonwealth', 'речь посполитая', 'rzeczpospolita',
  'grand duchy of lithuania', 'великое княжество литовское', 'вкл', 'czechoslovakia', 'чехословакия', 'yugoslavia', 'югославия',
  'east germany (ddr)', 'west germany (brd)', 'гдр', 'фрг', 'mandatory palestine', 'pale of settlement', 'galicia', 'галиция',
  'bessarabia', 'бессарабия', 'courland', 'курляндия', 'livonia', 'лифляндия', 'silesia', 'bohemia', 'moravia', 'transylvania', 'kingdom of hungary',
]);

// \b knows only Latin letters, so the word edges are spelled out.
const word = (alternatives: string) => new RegExp(`(?<![\\p{L}\\d])(?:${alternatives})(?![\\p{L}\\d])\\.?`, 'giu');

const REGION_WORDS = word(
  'губерни[яи]|губ|г-я|уезда?|у|волость|вол|область|обл|района?|р-н|повета?|пов|павет|воеводство|воев|ваяводства|край|республика|округа?|стан|приход|сельсовета?|с/с|' +
  'раен|вобласць|вобл|' +
  'governorate|guberni?y?a|uezd|uyezd|ujezd|volost|oblast|voblasts?|raion|rayon|rajon|district|region|province|county|parish|state|shire|' +
  'powiat|pow|wojew[oó]dztwo|woj|gmina|gm|gubernia',
);
const SETTLEMENT_WORDS =
  /^(?:(?:г|гор|город|д|дер|деревня|с|село|м|мест|местечко|п|пос|пгт|поселок|рп|х|хут|хутор|ст|ст-ца|станица|аг|агрогородок|фольв|фольварк|заст|застенок|околица|им|имение|сл|слобода|вёска|веска|горад|мястэчка|village of|town of|city of|village|wieś|miasto|miasteczko|folwark)(?:\.\s*|\s+))+(?=[\p{L}«"])/iu;
const ADDRESS_WORDS = word('ул|улица|street|avenue|road|проспект|пр-т|переулок|пер|дом|кв|ulica|ul|(?<=\\S\\s)(?:st|ave|rd)(?=\\.?$)');

/** "борисовский", "борисовская" and "Borisovskiy" all give the same stem as "борисов". */
function stem(w: string): string {
  return w
    .replace(/(?:цк|ск)(?:ая|ий|ой|ое|ого|ой|і|ая)$|ск$|(?:ый|ий|ая|ое)$/u, '')
    .replace(/(?:ck|sk|tsk)(?:aya|aia|iy|ij|ii|y|i|yi|a|ie|e|oye|oe)$|sk$/, '');
}

const LATIN: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya', і: 'i', ў: 'u',
};
const toLatin = (s: string) => s.replace(/[а-яіў]/g, (c) => LATIN[c] ?? c);

/** Stems to compare a region by, in Latin letters: gazetteers mostly write them that way. */
export function regionStems(region: string): string[] {
  return foldName(region)
    .replace(REGION_WORDS, ' ')
    .split(/[^\p{L}]+/u)
    .map((w) => toLatin(stem(w)))
    .filter((w) => w.length >= 3);
}

export function parsePlaceText(text: string): PlaceQuery {
  const parts = text
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .split(/[,;]/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  let country: string | null = null;
  let marked: string | null = null;
  const plain: string[] = [];
  const regions: string[] = [];

  // The country stands last, or first in Russian order. In the middle, "Georgia" is a state.
  const edge = parts.length > 1 ? [parts.length - 1, 0] : [];
  let countryAt = -1;
  for (const i of edge) {
    const code = countryCode(fold(parts[i]!));
    if (code) {
      country = code;
      countryAt = i;
      break;
    }
  }

  parts.forEach((part, i) => {
    if (i === countryAt || FORMER_STATES.has(fold(part))) return;
    if (parts.length === 1 && countryCode(fold(part))) return;
    const rest = part.replace(SETTLEMENT_WORDS, '');
    if (rest !== part && !marked) {
      marked = rest;
      return;
    }
    REGION_WORDS.lastIndex = 0;
    if (REGION_WORDS.test(part)) {
      regions.push(...regionStems(part));
      return;
    }
    ADDRESS_WORDS.lastIndex = 0;
    if (/\d/.test(part) || ADDRESS_WORDS.test(part)) return;
    plain.push(part);
  });

  const settlement = marked ?? plain.shift() ?? null;
  regions.push(...plain.flatMap(regionStems));
  return {
    settlement: settlement ? settlement.replace(/[«»"“”]/g, '').replace(/[.\s]+$/, '').trim() || null : null,
    country,
    regions: [...new Set(regions)],
  };
}

/** The settlement and what is written around it: "Осиновка" and "Борисовский уезд, Минская губерния". */
export function splitPlaceText(text: string): { name: string; rest: string } {
  const { settlement } = parsePlaceText(text);
  if (!settlement) return { name: text, rest: '' };
  const parts = text.split(/[,;]/).map((p) => p.trim()).filter(Boolean);
  const at = parts.findIndex((p) => p.includes(settlement));
  return { name: settlement, rest: parts.filter((_, i) => i !== at).join(', ') };
}
