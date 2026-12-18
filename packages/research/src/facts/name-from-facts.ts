import { FACT_SEX_VALUES, type FactSex } from '@ancstra/db/vocab';

/**
 * Turn a factsheet's name and sex facts into the values a person needs.
 * Used when promoting a factsheet and when looking for duplicates, so both
 * read a name the same way.
 *
 * Order for names:
 *  1. `given_name` / `surname` facts, used as written.
 *  2. A `name` fact written "Given /Surname/" (GEDCOM style): the text between
 *     the slashes is the surname, the text before them the given name.
 *  3. Any other `name` fact: first word is the given name, the rest the surname.
 * Word order is never guessed from endings.
 */

export interface NameFact {
  factType: string;
  factValue: string;
  confidence?: string | null;
  /** 0/false = rejected, 1/true = accepted, null/undefined = not decided. */
  accepted?: number | boolean | null;
}

export interface ResolvedName {
  givenName: string;
  surname: string;
}

const CONFIDENCE_RANK: Record<string, number> = { high: 3, medium: 2, low: 1, unknown: 0 };

/** The best non-rejected fact of a type: highest confidence, then accepted over undecided, then first. */
export function pickFact(facts: NameFact[], factType: string): NameFact | undefined {
  let best: NameFact | undefined;
  let bestScore = -1;
  for (const f of facts) {
    if (f.factType !== factType || f.accepted === 0 || f.accepted === false) continue;
    if (f.factValue.trim() === '') continue;
    const score = (CONFIDENCE_RANK[f.confidence ?? 'medium'] ?? 0) * 2 + (f.accepted ? 1 : 0);
    if (score > bestScore) {
      best = f;
      bestScore = score;
    }
  }
  return best;
}

/** "Pyotr Sergeevich /Testov/" -> given "Pyotr Sergeevich", surname "Testov". Text after the slashes is dropped. */
export function parseSlashedName(value: string): ResolvedName | null {
  const m = /^([^/]*)\/([^/]+)\/(.*)$/.exec(value);
  if (!m) return null;
  const surname = m[2].trim().replace(/\s+/g, ' ');
  if (!surname) return null;
  return { givenName: m[1].trim().replace(/\s+/g, ' '), surname };
}

/** Null when the facts hold no name at all. */
export function resolveName(facts: NameFact[]): ResolvedName | null {
  const given = pickFact(facts, 'given_name');
  const sur = pickFact(facts, 'surname');
  if (given || sur) {
    return { givenName: given?.factValue.trim() ?? '', surname: sur?.factValue.trim() ?? '' };
  }
  const name = pickFact(facts, 'name');
  if (!name) return null;
  const slashed = parseSlashedName(name.factValue);
  if (slashed) return slashed;
  const parts = name.factValue.trim().split(/\s+/);
  return { givenName: parts[0] ?? '', surname: parts.slice(1).join(' ') };
}

/** M, F or U from the best `sex` fact; U when there is none or it is not a valid code. */
export function resolveSex(facts: NameFact[]): FactSex {
  const value = pickFact(facts, 'sex')?.factValue.trim().toUpperCase();
  return (FACT_SEX_VALUES as readonly string[]).includes(value ?? '') ? (value as FactSex) : 'U';
}
