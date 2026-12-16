/**
 * Display formatting for GEDCOM-style date strings ("ABT 1905", "BET 1880 AND 1885",
 * "15 MAR 1872"). Display only: stored values, edit fields, sorting and exports
 * keep using the raw string.
 */

type DisplayLocale = 'en' | 'ru';

const MONTH_KEYS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] as const;

const MONTH_NAMES: Record<DisplayLocale, readonly string[]> = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  ru: ['янв.', 'февр.', 'мар.', 'апр.', 'мая', 'июн.', 'июл.', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.'],
};

const QUALIFIERS: Record<DisplayLocale, Record<string, string>> = {
  en: { ABT: 'about', BEF: 'before', AFT: 'after', EST: 'estimated', CAL: 'calculated' },
  ru: { ABT: 'ок.', BEF: 'до', AFT: 'после', EST: 'оценочно', CAL: 'расчётно' },
};

const BETWEEN: Record<DisplayLocale, { between: string; and: string }> = {
  en: { between: 'between', and: 'and' },
  ru: { between: 'между', and: 'и' },
};

function resolveLocale(locale: string): DisplayLocale {
  return locale.toLowerCase().startsWith('ru') ? 'ru' : 'en';
}

function monthIndex(token: string): number {
  const key = token.toLowerCase().slice(0, 3);
  const idx = MONTH_KEYS.indexOf(key as (typeof MONTH_KEYS)[number]);
  if (idx === -1) return -1;
  // Accept "MAR" or a full English name ("March"), nothing else.
  const lower = token.toLowerCase();
  const full = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'][idx];
  return lower === key || lower === full || (idx === 8 && lower === 'sept') ? idx : -1;
}

/** Format a plain date ("1905", "MAR 1872", "15 MAR 1872", "1872-03-15"); null if not recognised. */
function formatPlainDate(raw: string, locale: DisplayLocale): string | null {
  const s = raw.trim();
  if (!s) return null;

  if (/^\d{3,4}$/.test(s)) return String(parseInt(s, 10));

  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    const month = parseInt(iso[2], 10) - 1;
    const day = parseInt(iso[3], 10);
    if (month < 0 || month > 11 || day < 1 || day > 31) return null;
    return `${day} ${MONTH_NAMES[locale][month]} ${iso[1]}`;
  }

  const full = s.match(/^(\d{1,2})\s+([A-Za-z]+)\.?\s+(\d{3,4})$/);
  if (full) {
    const month = monthIndex(full[2]);
    const day = parseInt(full[1], 10);
    if (month === -1 || day < 1 || day > 31) return null;
    return `${day} ${MONTH_NAMES[locale][month]} ${parseInt(full[3], 10)}`;
  }

  const monthYear = s.match(/^([A-Za-z]+)\.?\s+(\d{3,4})$/);
  if (monthYear) {
    const month = monthIndex(monthYear[1]);
    if (month === -1) return null;
    return `${MONTH_NAMES[locale][month]} ${parseInt(monthYear[2], 10)}`;
  }

  return null;
}

/**
 * Turn a GEDCOM-style date into a readable, localised string.
 * Never throws. Empty input gives an empty string; input that is not
 * recognised is returned unchanged.
 */
export function formatGenealogicalDate(
  dateOriginal: string | null | undefined,
  locale: 'en' | 'ru' | string,
): string {
  if (dateOriginal == null) return '';
  try {
    const raw = String(dateOriginal);
    const s = raw.trim();
    if (!s) return raw;
    const loc = resolveLocale(String(locale ?? 'en'));

    const range = s.match(/^BET\s+(.+?)\s+AND\s+(.+)$/i);
    if (range) {
      const a = formatPlainDate(range[1], loc);
      const b = formatPlainDate(range[2], loc);
      if (a === null || b === null) return raw;
      return `${BETWEEN[loc].between} ${a} ${BETWEEN[loc].and} ${b}`;
    }

    const qualified = s.match(/^(ABT|BEF|AFT|EST|CAL)\.?\s+(.+)$/i);
    if (qualified) {
      const date = formatPlainDate(qualified[2], loc);
      if (date === null) return raw;
      return `${QUALIFIERS[loc][qualified[1].toUpperCase()]} ${date}`;
    }

    return formatPlainDate(s, loc) ?? raw;
  } catch {
    return typeof dateOriginal === 'string' ? dateOriginal : '';
  }
}
