/**
 * Name normalisation shared by person search and duplicate matching.
 *
 * Rules:
 * - Unicode-aware lower-casing (Cyrillic, Greek, Latin alike).
 * - ё → е (Ё → Е before lower-casing): Russian and Belarusian texts write ё
 *   inconsistently, so "Пётр" and "Петр" must compare equal.
 * - Latin diacritics are folded (é → e, ż → z) and a few Latin letters that
 *   have no Unicode decomposition are mapped by hand (ł → l, ø → o, ß → ss).
 * - Every other Cyrillic letter is kept as is. Under NFD, й decomposes into
 *   и + combining breve and ў into у + combining breve, so marks are only
 *   stripped when they follow a basic Latin letter.
 * - Whitespace runs collapse to a single space; leading/trailing space is trimmed.
 *
 * This module has no imports so client bundles can use it through the
 * `@ancstra/shared/name-normalize` subpath without pulling in the logger.
 */

/**
 * Single-character folds applied after lower-casing. Keys are lower-case.
 * ё is the only Cyrillic entry on purpose (see module comment).
 */
export const NAME_CHAR_FOLDS: Readonly<Record<string, string>> = {
  'ё': 'е',
  'ł': 'l',
  'đ': 'd',
  'ø': 'o',
  'ß': 'ss',
  'æ': 'ae',
  'œ': 'oe',
  'ı': 'i',
  'ħ': 'h',
};

/**
 * The same folds as case-sensitive pairs (upper and lower case), for SQL
 * `replace()` chains. SQLite has no Unicode-aware lower(), so the SQL side
 * must list both cases; the FTS5 unicode61 tokenizer does the case folding.
 */
export const NAME_CHAR_FOLD_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['ё', 'е'], ['Ё', 'Е'],
  ['ł', 'l'], ['Ł', 'L'],
  ['đ', 'd'], ['Đ', 'D'],
  ['ø', 'o'], ['Ø', 'O'],
  ['ß', 'ss'], ['ẞ', 'SS'],
  ['æ', 'ae'], ['Æ', 'AE'],
  ['œ', 'oe'], ['Œ', 'OE'],
  ['ı', 'i'],
  ['ħ', 'h'], ['Ħ', 'H'],
];

const CHAR_FOLD_RE = new RegExp(`[${Object.keys(NAME_CHAR_FOLDS).join('')}]`, 'gu');

// After NFD: a basic Latin letter followed by one or more combining marks.
// Restricting to [a-z] keeps й, ў, ї (and any other non-Latin letter) intact.
const LATIN_WITH_MARKS_RE = /([a-z])\p{M}+/gu;

/**
 * Normalise a name (or a search query) for comparison.
 *
 * @example normalizeName('ПЁТР  Дробышёвский') === 'петр дробышевский'
 * @example normalizeName('Łukasz José') === 'lukasz jose'
 * @example normalizeName('Андрей') === 'андрей' // й kept
 */
export function normalizeName(input: string | null | undefined): string {
  if (!input) return '';
  return input
    .normalize('NFC')
    .toLowerCase()
    .replace(CHAR_FOLD_RE, (ch) => NAME_CHAR_FOLDS[ch] ?? ch)
    .normalize('NFD')
    .replace(LATIN_WITH_MARKS_RE, '$1')
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Build a SQLite expression that applies NAME_CHAR_FOLD_PAIRS to `expr`
 * with nested `replace()` calls. Case folding and Latin diacritic removal are
 * left to the FTS5 unicode61 tokenizer (`remove_diacritics 2`), which does
 * both and leaves й/ў/ї alone; combined, an index built from this
 * expression agrees with `normalizeName` on the query side.
 *
 * `expr` is inserted verbatim: pass a column reference, never user input.
 */
export function sqlNameFoldExpr(expr: string): string {
  let out = expr;
  for (const [from, to] of NAME_CHAR_FOLD_PAIRS) {
    out = `replace(${out}, '${from}', '${to}')`;
  }
  return out;
}
