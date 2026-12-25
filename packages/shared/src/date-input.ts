/**
 * Read a date the way people type it into a genealogy form and turn it into
 * the stored GEDCOM-style string ("ABT 1850", "15 Mar 1872",
 * "BET 1850 AND 1855") plus a YYYYMMDD sort key.
 *
 * Accepts English and Russian month names and qualifiers, ISO dates and
 * day-first numeric dates ("15.03.1872"). A slash date is read only when the
 * order is certain ("29/02/1948"); "03/04/1950" could be either and is
 * rejected. Display goes through formatGenealogicalDate, which reads the
 * canonical strings produced here.
 */

export type DateQualifier = 'ABT' | 'BEF' | 'AFT' | 'EST' | 'CAL';

export interface ParsedDateInput {
  /** Canonical stored string, e.g. "ABT 15 Mar 1872". */
  value: string;
  /** YYYYMMDD of the (first) date, for sorting. */
  sort: number;
  /** YYYYMMDD of the second date of a BET range. */
  endSort: number | null;
  qualifier: DateQualifier | 'BET' | null;
}

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const EN_MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

// Nominative and genitive forms: "март 1872", "15 марта 1872".
const RU_MONTHS: readonly (readonly string[])[] = [
  ['январь', 'января'], ['февраль', 'февраля'], ['март', 'марта'],
  ['апрель', 'апреля'], ['май', 'мая'], ['июнь', 'июня'],
  ['июль', 'июля'], ['август', 'августа'], ['сентябрь', 'сентября'],
  ['октябрь', 'октября'], ['ноябрь', 'ноября'], ['декабрь', 'декабря'],
];

const QUALIFIER_WORDS: Record<string, DateQualifier> = {
  abt: 'ABT', about: 'ABT', ca: 'ABT', c: 'ABT', circa: 'ABT', approx: 'ABT',
  около: 'ABT', ок: 'ABT', примерно: 'ABT', прим: 'ABT',
  bef: 'BEF', before: 'BEF', до: 'BEF',
  aft: 'AFT', after: 'AFT', после: 'AFT',
  est: 'EST', estimated: 'EST', оценочно: 'EST',
  cal: 'CAL', calculated: 'CAL', расчётно: 'CAL', расчетно: 'CAL',
};

const QUALIFIER_SYMBOLS: Record<string, DateQualifier> = { '~': 'ABT', '<': 'BEF', '>': 'AFT' };

/** 0-based month index, or -1. Needs at least three letters. */
function monthIndex(token: string): number {
  const t = token.toLowerCase().replace(/\.$/, '');
  if (t.length < 3) return -1;
  if (t === 'sept') return 8;
  const en = EN_MONTHS.findIndex((m) => m.startsWith(t));
  if (en !== -1) return en;
  // "май"/"мая" are the only May forms; "мар" must not match them.
  return RU_MONTHS.findIndex((forms) => forms.some((f) => f.startsWith(t)));
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

interface PlainDate {
  value: string;
  sort: number;
}

function build(year: number, month?: number, day?: number): PlainDate | null {
  if (year < 100 || year > 9999) return null;
  if (month === undefined) return { value: String(year), sort: year * 10000 + 101 };
  if (month < 0 || month > 11) return null;
  if (day === undefined) {
    return { value: `${MONTH_ABBR[month]} ${year}`, sort: year * 10000 + (month + 1) * 100 + 1 };
  }
  if (day < 1 || day > daysInMonth(year, month)) return null;
  return {
    value: `${day} ${MONTH_ABBR[month]} ${year}`,
    sort: year * 10000 + (month + 1) * 100 + day,
  };
}

/** A single date with no qualifier. */
function parsePlain(raw: string): PlainDate | null {
  const s = raw.trim().replace(/\s+/g, ' ').replace(/\s*г\.?$/i, '');
  if (!s) return null;

  if (/^\d{3,4}$/.test(s)) return build(parseInt(s, 10));

  const iso = s.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/);
  if (iso) {
    return build(
      parseInt(iso[1], 10),
      parseInt(iso[2], 10) - 1,
      iso[3] ? parseInt(iso[3], 10) : undefined,
    );
  }

  // "03.1872" month and year, day-first numeric "15.03.1872".
  const monthYear = s.match(/^(\d{1,2})[./](\d{4})$/);
  if (monthYear) return build(parseInt(monthYear[2], 10), parseInt(monthYear[1], 10) - 1);

  const numeric = s.match(/^(\d{1,2})([./-])(\d{1,2})\2(\d{4})$/);
  if (numeric) {
    const a = parseInt(numeric[1], 10);
    const b = parseInt(numeric[3], 10);
    const year = parseInt(numeric[4], 10);
    if (numeric[2] === '.' || a > 12) return build(year, b - 1, a);
    if (b > 12) return build(year, a - 1, b);
    return null; // 03/04/1950: day and month order unknown
  }

  const words = s.replace(/,/g, ' ').split(' ').filter(Boolean);

  if (words.length === 2) {
    // "Mar 1872", "март 1872"
    const m = monthIndex(words[0]);
    if (m !== -1 && /^\d{3,4}$/.test(words[1])) return build(parseInt(words[1], 10), m);
  }

  if (words.length === 3) {
    // "15 Mar 1872", "15 марта 1872"
    if (/^\d{1,2}$/.test(words[0]) && /^\d{3,4}$/.test(words[2])) {
      const m = monthIndex(words[1]);
      if (m !== -1) return build(parseInt(words[2], 10), m, parseInt(words[0], 10));
    }
    // "March 15 1872", "March 15, 1872"
    if (/^\d{1,2}$/.test(words[1]) && /^\d{3,4}$/.test(words[2])) {
      const m = monthIndex(words[0]);
      if (m !== -1) return build(parseInt(words[2], 10), m, parseInt(words[1], 10));
    }
  }

  return null;
}

/**
 * Parse what someone typed into a date field. Returns null for empty input
 * and for input that cannot be read.
 */
export function parseDateInput(input: string | null | undefined): ParsedDateInput | null {
  if (!input) return null;
  const s = input.trim().replace(/\s+/g, ' ');
  if (!s) return null;

  // Ranges: "bet 1850 and 1855", "между 1850 и 1855", "1850-1855", "1850–1855"
  const between =
    s.match(/^(?:bet|between|между)\.?\s+(.+?)\s+(?:and|и|&)\s+(.+)$/i) ??
    s.match(/^(\d{3,4})\s*[-–—]\s*(\d{3,4})$/);
  if (between) {
    const a = parsePlain(between[1]);
    const b = parsePlain(between[2]);
    if (!a || !b || b.sort <= a.sort) return null;
    return { value: `BET ${a.value} AND ${b.value}`, sort: a.sort, endSort: b.sort, qualifier: 'BET' };
  }

  let qualifier: DateQualifier | null = null;
  let rest = s;

  const symbol = s.match(/^([~<>])\s*(.+)$/);
  if (symbol) {
    qualifier = QUALIFIER_SYMBOLS[symbol[1]];
    rest = symbol[2];
  } else {
    const word = s.match(/^([^\s\d.]+)\.?\s*(.+)$/);
    const q = word ? QUALIFIER_WORDS[word[1].toLowerCase()] : undefined;
    if (word && q) {
      qualifier = q;
      rest = word[2];
    }
  }

  const plain = parsePlain(rest);
  if (!plain) return null;
  return {
    value: qualifier ? `${qualifier} ${plain.value}` : plain.value,
    sort: plain.sort,
    endSort: null,
    qualifier,
  };
}
