import { normalizeName } from '@ancstra/shared/name-normalize';
import { yearLabel } from './lifespan';

export interface SearchablePerson {
  id: string;
  givenName: string;
  surname: string;
  birthDate?: string | null;
  deathDate?: string | null;
}

/**
 * Client-side person matcher for the tree's jump-to-person box. Works on the
 * persons already loaded for the canvas, so results are instant and never
 * leave the page. Every query token must appear in the person's name or
 * birth/death year; tokens that start a word rank higher than mid-word hits.
 * Case- and ё-insensitive via the shared name normaliser.
 */
export function searchPersons<P extends SearchablePerson>(
  persons: readonly P[],
  query: string,
  limit = 30,
): P[] {
  const tokens = normalizeName(query).split(' ').filter(Boolean);
  if (tokens.length === 0) return [];

  const scored: { p: P; score: number }[] = [];
  for (const p of persons) {
    const birth = yearLabel(p.birthDate)?.replace(/[~<>]/, '') ?? '';
    const death = yearLabel(p.deathDate)?.replace(/[~<>]/, '') ?? '';
    const hay = normalizeName(`${p.givenName} ${p.surname} ${birth} ${death}`);
    const words = hay.split(' ');
    let score = 0;
    let ok = true;
    for (const t of tokens) {
      if (words.some((w) => w.startsWith(t))) score += 2;
      else if (hay.includes(t)) score += 1;
      else { ok = false; break; }
    }
    if (ok) scored.push({ p, score });
  }

  scored.sort((a, b) =>
    b.score - a.score
    || a.p.surname.localeCompare(b.p.surname)
    || a.p.givenName.localeCompare(b.p.givenName));
  return scored.slice(0, limit).map((s) => s.p);
}
