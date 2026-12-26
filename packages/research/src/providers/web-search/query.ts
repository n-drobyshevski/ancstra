/**
 * Pure helpers (no node imports, safe for client bundles) that turn what is
 * known about a person into a web search query.
 */
export interface GenealogyQueryInput {
  givenName?: string;
  surname?: string;
  birthYear?: number | string;
  deathYear?: number | string;
  location?: string;
  birthPlace?: string;
  freeText?: string;
}

const CYRILLIC = /\p{Script=Cyrillic}/u;
const QUOTE = /["«»“”„]/;

const words = (parts: Array<string | number | undefined>) =>
  parts.map((p) => (p === undefined ? '' : String(p).trim())).filter(Boolean).join(' ');

/**
 * One query for a person. Cyrillic names: the surname alone in quotes, then
 * the rest. A quoted full name misses "Surname Given Patronymic", the usual
 * order in Russian records, and the English word "genealogy" brings pages
 * without the surname (measured on Yandex, December 2026: 21 useful results of
 * 45 against 17). Latin names showed no such difference and keep the full name
 * in quotes. Free text goes out as written, with nothing added.
 */
export function buildGenealogyQuery(query: GenealogyQueryInput): string {
  const { givenName, surname } = query;
  const details = [query.birthYear, query.deathYear, query.location, query.birthPlace, query.freeText];
  const name = words([givenName, surname]);
  if (!name) return words(details);
  if (surname && CYRILLIC.test(name)) return words([`"${surname.trim()}"`, givenName, ...details]);
  return words([`"${name}"`, 'genealogy', ...details]);
}

/** Lower case, "ё" as "е", Latin letters without accents. Keeps the length, so positions still fit the original. */
function fold(text: string): string {
  return Array.from({ length: text.length }, (_, i) => {
    const c = text[i]!.toLowerCase();
    if (c === 'ё') return 'е';
    if (c === 'ł') return 'l';
    const base = /\p{Script=Latin}/u.test(c) ? c.normalize('NFD')[0]! : c;
    return base.length === 1 ? base : text[i]!;
  }).join('');
}

/** The part of a surname that stays the same in "Вербицкий", "Вербицкая" and "Вербицких", or in "Kowalski" and "Kowalska". */
function stem(surname: string): string {
  const s = fold(surname.trim());
  const cut = CYRILLIC.test(s) ? s.replace(/(ий|ый|ой|ая|яя|[аяоейьуюыи])$/, '') : s.replace(/[aiey]$/, '');
  return cut.length >= 3 ? cut : s;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Polish case endings (after `fold`) and the English "s". */
const LATIN_ENDING = '(?:s|a|e|i|y|ie|em|im|ich|iej|iego|iemu|ego|ow|owi|owie)?';

/** Where `text` names one of the surnames, in any case or gender form: `[start, end]` pairs in order. */
export function findSurnames(text: string, surnames: readonly string[]): Array<[number, number]> {
  const stems = [...new Set(surnames.filter((s) => s.trim()).map(stem))];
  if (stems.length === 0) return [];
  // Case endings. Russian ones are too many to list, so any few letters pass,
  // fewer after a short stem: "Лис" is not "лисица".
  const forms = stems.map((s) => `${escape(s)}${CYRILLIC.test(s) ? `\\p{L}{0,${s.length < 5 ? 2 : 3}}` : LATIN_ENDING}`);
  const re = new RegExp(`(?<!\\p{L})(?:${forms.join('|')})(?!\\p{L})`, 'gu');
  return [...fold(text).matchAll(re)].map((m) => [m.index, m.index + m[0].length]);
}

/** Single words the query has in quotes: what a page must name to be of use. */
export function quotedWords(query: string): string[] {
  return [...query.matchAll(/["«“„]([^"«»“”„]+)["»”“]/g)].map((m) => m[1]!.trim()).filter((w) => w && !/\s/.test(w));
}

/**
 * Put known surnames in quotes, so that the engine cannot leave them out. A
 * query that already has quotes stays as it is: its author decided.
 */
export function quoteSurnames(query: string, surnames: readonly string[]): string {
  if (QUOTE.test(query)) return query;
  const known = new Set(surnames.map((s) => fold(s.trim())).filter(Boolean));
  return query.replace(/[\p{L}'’-]+/gu, (word) => (known.has(fold(word)) ? `"${word}"` : word));
}
