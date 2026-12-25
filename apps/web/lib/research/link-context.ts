import type { LinkContext } from '@ancstra/research/links';
import type { PersonDetail } from '@ancstra/shared';

/** Extract a 4-digit year from free-form genealogy dates ("1890", "ABT 1890", "12 MAR 1890"). */
export function parseYear(date: string | null | undefined): number | undefined {
  if (!date) return undefined;
  const m = /(?<!\d)(\d{4})(?!\d)/.exec(date);
  return m ? Number(m[1]) : undefined;
}

export function personLinkContext(
  person: Pick<PersonDetail, 'givenName' | 'surname' | 'birthDate' | 'deathDate' | 'birthPlace'>,
): LinkContext {
  return {
    given: person.givenName || undefined,
    surname: person.surname || undefined,
    birthYear: parseYear(person.birthDate),
    deathYear: parseYear(person.deathDate),
    place: person.birthPlace || undefined,
  };
}
