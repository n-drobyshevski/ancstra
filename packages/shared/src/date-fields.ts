import { parseDateInput, type DateQualifier } from './date-input';
import { parseDateToSort } from './dates';
import type { Event } from './types';

/**
 * One place that turns a typed date into every column the events table keeps
 * for it: the text, the sort key, the modifier and the end of a range. Every
 * writer (person edit, events routes, new person, merge, promotion) goes
 * through here, so the modifier cannot drift from the text.
 */

export type StoredDateModifier = NonNullable<Event['dateModifier']>;
export type QualifierCode = DateQualifier | 'BET';

const QUALIFIER_TO_MODIFIER: Record<QualifierCode, StoredDateModifier> = {
  ABT: 'about',
  EST: 'estimated',
  CAL: 'calculated',
  BEF: 'before',
  AFT: 'after',
  BET: 'between',
};

const MODIFIER_TO_QUALIFIER: Partial<Record<StoredDateModifier, QualifierCode | null>> = {
  exact: null,
  about: 'ABT',
  estimated: 'EST',
  calculated: 'CAL',
  before: 'BEF',
  after: 'AFT',
  between: 'BET',
  interpreted: 'ABT',
};

// Stored GEDCOM-style text the input parser cannot fully read ("BEF 1900s").
const GEDCOM_PREFIX = /^(ABT|EST|CAL|BEF|AFT|BET)\b\.?/i;

/**
 * The qualifier a date's text carries, read with the same parser the date
 * input uses (so "before", "до", "c.", "<" all count). null = no qualifier.
 */
export function dateQualifierOf(text: string | null | undefined): QualifierCode | null {
  if (!text) return null;
  const parsed = parseDateInput(text);
  if (parsed) return parsed.qualifier;
  const m = text.trim().match(GEDCOM_PREFIX);
  return m ? (m[1].toUpperCase() as QualifierCode) : null;
}

/**
 * Qualifier for a stored modifier: a code, null for "exact", undefined when no
 * modifier is stored (the caller then reads the text).
 */
export function modifierToQualifier(modifier: string | null | undefined): QualifierCode | null | undefined {
  if (modifier == null) return undefined;
  const q = MODIFIER_TO_QUALIFIER[modifier as StoredDateModifier];
  return q === undefined ? undefined : q;
}

export interface DateFields {
  dateOriginal: string | null;
  dateSort: number | null;
  dateModifier: StoredDateModifier | null;
  dateEndSort: number | null;
}

/**
 * Columns for a typed date. Empty text clears all four. Text that cannot be
 * read is kept as typed with no sort key and the "exact" modifier.
 */
export function dateFieldsFromText(text: string | null | undefined): DateFields {
  const v = text?.trim() ?? '';
  if (!v) return { dateOriginal: null, dateSort: null, dateModifier: null, dateEndSort: null };
  const parsed = parseDateInput(v);
  const q = parsed ? parsed.qualifier : dateQualifierOf(v);
  return {
    dateOriginal: v,
    dateSort: parseDateToSort(v),
    dateModifier: q ? QUALIFIER_TO_MODIFIER[q] : 'exact',
    dateEndSort: parsed?.endSort ?? null,
  };
}
