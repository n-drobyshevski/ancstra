/**
 * The one place that decides how a tree person may be shown to Claude.
 *
 * Rule: a living person is an id and nothing else. No name, no dates, no
 * sex, in tool results, errors or text the connector stores (titles, thread
 * reasons) and that a later call reads back. Tools never build a person's
 * name by hand; they go through these functions, and
 * `__tests__/mcp/privacy.test.ts` calls every tool against a living person.
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { personNames, persons, type FamilyDatabase } from '@ancstra/db';
import type { DuplicateMatch } from '@ancstra/research';
import { LIVING_LABEL, maskedName, nameOrId } from '@ancstra/shared';
import { McpToolError } from './auth';

export { LIVING_LABEL, maskedName, nameOrId };

export const LIVING_REFUSAL =
  'This person may be living. Ancstra does not research living people through the connector.';

interface PersonNameParts {
  id: string;
  isLiving: boolean;
  givenName?: string | null;
  surname?: string | null;
}

export type MaskedPerson = { id: string; name: string; living?: true };

/** The id and display name of a person; a living person is `{ id, name: "Living person", living: true }`. */
export function maskPerson(p: PersonNameParts): MaskedPerson {
  return p.isLiving
    ? { id: p.id, name: LIVING_LABEL, living: true }
    : { id: p.id, name: maskedName(p) };
}

interface MaskedExplanation {
  /** Field names only: name, birth_date, death_date, birth_place, relatives, patronymic, sex. */
  matched: string[];
  contradicts: string[];
  missing: string[];
  /** Checked before and found to belong to another family: why, or true when no reason was given. */
  notOurs?: string | true;
}

export type MaskedDuplicate =
  | ({ personId: string; living: true; score: number; matchedFields: string[] } & MaskedExplanation)
  | ({ personId: string; givenName: string; surname: string; score: number; matchedFields: string[]; details?: string[] } & MaskedExplanation);

/**
 * A duplicate candidate for Claude. A living match keeps the id, the score and
 * which fields agree, disagree or are missing; never a name or a value
 * (`details` quotes values, so it is dropped).
 */
export function maskDuplicate(d: DuplicateMatch): MaskedDuplicate {
  const explanation = {
    matched: d.matched, contradicts: d.contradicts, missing: d.missing,
    ...(d.notOurs ? { notOurs: notOursForClaude(d, d.living) } : {}),
  };
  if (d.living) return { personId: d.personId, living: true, score: d.score, matchedFields: d.matchedFields, ...explanation };
  return {
    personId: d.personId, givenName: d.givenName, surname: d.surname, score: d.score, matchedFields: d.matchedFields, ...explanation,
    ...(d.details ? { details: d.details } : {}),
  };
}

/** Why somebody is not ours. The reason may name them, so for a living person it is only `true`. */
export const notOursForClaude = (p: { notOurs?: { reason: string | null } }, living: boolean): string | true =>
  (!living && p.notOurs?.reason) || true;

/** How a duplicate candidate reads inside a sentence. */
export function describeDuplicate(d: DuplicateMatch): string {
  return d.living ? `a possibly living person (${d.personId})` : `${d.givenName} ${d.surname} (${d.personId})`;
}

/** Ids among `ids` that belong to a living person. */
export async function livingPersonIds(db: FamilyDatabase, ids: string[]): Promise<Set<string>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Set();
  const rows = await db
    .select({ id: persons.id })
    .from(persons)
    .where(and(inArray(persons.id, unique), eq(persons.isLiving, true)))
    .all();
  return new Set(rows.map((r) => r.id));
}

/** Refuse research on living people. The message carries no name. */
export async function assertNotLiving(db: FamilyDatabase, ids: string[]): Promise<void> {
  if ((await livingPersonIds(db, ids)).size > 0) throw new McpToolError(LIVING_REFUSAL);
}

/**
 * Masked people for a list of ids, in the order given (unknown or deleted ids
 * are left out). A living person is `{ id, name: "Living person", living: true }`
 * and their name is never read.
 */
export async function maskPersonsById(db: FamilyDatabase, ids: string[]): Promise<MaskedPerson[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const rows = await db
    .select({ id: persons.id, isLiving: persons.isLiving })
    .from(persons)
    .where(and(inArray(persons.id, unique), isNull(persons.deletedAt)))
    .all();
  const dead = rows.filter((r) => !r.isLiving).map((r) => r.id);
  const names = dead.length
    ? await db
        .select({ personId: personNames.personId, givenName: personNames.givenName, surname: personNames.surname })
        .from(personNames)
        .where(and(inArray(personNames.personId, dead), eq(personNames.isPrimary, true)))
        .all()
    : [];
  const nameOf = new Map(names.map((n) => [n.personId, n]));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return unique.flatMap((id) => {
    const row = byId.get(id);
    if (!row) return [];
    const n = nameOf.get(id);
    return [maskPerson({ id, isLiving: row.isLiving, givenName: n?.givenName, surname: n?.surname })];
  });
}
