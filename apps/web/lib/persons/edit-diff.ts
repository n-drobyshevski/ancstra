import type { Person, PersonDetail } from '@ancstra/shared';
import { statedLiving } from '@ancstra/shared/living';

/** A person's own fields as a form holds them: text is never null. */
export interface PersonFieldValues {
  givenName: string;
  surname: string;
  sex: Person['sex'];
  birthDate: string;
  birthPlace: string;
  deathDate: string;
  deathPlace: string;
  /** What somebody said; null while it is worked out from the dates. */
  isLiving: boolean | null;
  unconfirmed: boolean;
  notes: string;
}
export type PersonField = keyof PersonFieldValues;

export function personFieldValues(person: Person): PersonFieldValues {
  return {
    givenName: person.givenName ?? '',
    surname: person.surname ?? '',
    sex: person.sex,
    birthDate: person.birthDate ?? '',
    birthPlace: person.birthPlace ?? '',
    deathDate: person.deathDate ?? '',
    deathPlace: person.deathPlace ?? '',
    isLiving: statedLiving(person),
    unconfirmed: Boolean(person.unconfirmed),
    notes: person.notes ?? '',
  };
}

const norm = (v: string | boolean | null) => (typeof v === 'string' ? v.trim() : v);

/**
 * The body of `PUT /api/persons/[id]` for an edit: only the fields that
 * changed, and in `base` what they held when the editor opened. The server
 * refuses a field that someone else changed since. Null when nothing changed.
 */
export function personEditBody(initial: PersonFieldValues, values: PersonFieldValues) {
  const changed = (Object.keys(values) as PersonField[]).filter((f) => norm(values[f]) !== norm(initial[f]));
  if (changed.length === 0) return null;
  const pick = (from: PersonFieldValues) =>
    Object.fromEntries(changed.map((f) => [f, norm(from[f])])) as Partial<PersonFieldValues>;
  return { ...pick(values), base: pick(initial) };
}

export interface PersonEditConflict {
  /** The fields someone else changed. Nothing was saved. */
  fields: PersonField[];
  current: PersonDetail;
}

/** Reads the answer to an edit; null unless the server refused it because of `base`. */
export function personEditConflict(status: number, body: unknown): PersonEditConflict | null {
  const b = body as Partial<PersonEditConflict> | null;
  return status === 409 && b?.fields?.length && b.current ? { fields: b.fields, current: b.current } : null;
}
