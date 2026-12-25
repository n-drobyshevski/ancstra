/**
 * Name rules for people who may be living. Anything that leaves the app
 * toward Claude or into stored text that Claude reads back goes through
 * these, so there is one place that decides what a living person is shown as.
 */

/** What a living person is called in responses. */
export const LIVING_LABEL = 'Living person';

interface NameParts {
  id: string;
  isLiving: boolean;
  givenName?: string | null;
  surname?: string | null;
}

/** Display name for a response: the label for a living person, else "Given Surname". */
export function maskedName(p: NameParts): string {
  return p.isLiving ? LIVING_LABEL : fullName(p);
}

/**
 * Name for text that is stored and read back later (factsheet titles, thread
 * reasons): the person's id for a living person, else "Given Surname"
 * (the id too when the name is empty).
 */
export function nameOrId(p: NameParts): string {
  return p.isLiving ? p.id : fullName(p) || p.id;
}

function fullName(p: Pick<NameParts, 'givenName' | 'surname'>): string {
  return [p.givenName, p.surname].filter(Boolean).join(' ');
}
