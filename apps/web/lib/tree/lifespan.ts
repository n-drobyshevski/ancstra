import { dateQualifierOf, modifierToQualifier } from '@ancstra/shared/date-fields';

/**
 * Year-only labels for tree cards. Full dates stay in the detail panel and
 * the card's title attribute; the card itself shows a scannable lifespan
 * such as `1842 – 1907`, the convention in printed pedigree charts.
 *
 * Qualifiers use language-neutral marks so no translation is needed:
 * `~1880` (about / estimated / calculated / between), `<1880` (before),
 * `>1880` (after).
 *
 * The qualifier comes from the stored modifier when the caller has it, else
 * from the date text read with the same parser as the date input (so
 * "before", "до", "c." work as well as "BEF").
 */
export function yearLabel(raw: string | null | undefined, modifier?: string | null): string | null {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const year = s.match(/\d{4}/)?.[0] ?? s.match(/\b\d{3}\b/)?.[0];
  if (!year) return null;
  const stored = modifierToQualifier(modifier);
  // A stored 'exact' can be stale: rows saved before the modifier was written
  // on edit keep 'exact' while the text says "BEF 1561". Only a stored
  // qualifier wins; otherwise the text decides.
  const q = stored ? stored : dateQualifierOf(s);
  if (q === 'BEF') return `<${year}`;
  if (q === 'AFT') return `>${year}`;
  if (q) return `~${year}`;
  return year;
}

export type LifespanParts =
  | { kind: 'range'; birth: string; death: string }
  | { kind: 'living'; birth: string }
  | { kind: 'born'; birth: string }
  | { kind: 'died'; death: string }
  | { kind: 'none' };

export function lifespanParts(
  birthDate: string | null | undefined,
  deathDate: string | null | undefined,
  isLiving: boolean,
): LifespanParts {
  const birth = yearLabel(birthDate);
  const death = yearLabel(deathDate);
  if (birth && death) return { kind: 'range', birth, death };
  if (birth && isLiving) return { kind: 'living', birth };
  if (birth) return { kind: 'born', birth };
  if (death) return { kind: 'died', death };
  return { kind: 'none' };
}
