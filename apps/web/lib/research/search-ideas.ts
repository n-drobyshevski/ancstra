import { queryKey } from './page-key';

export interface SearchIdea {
  query: string;
  /** Sources to ask instead of the usual one, as in the `in` parameter of the search page. */
  sources?: string;
}

export interface IdeaSubject {
  /** Every name of the person, the main one first. */
  names: Array<{ given: string; surname: string }>;
  sex: 'M' | 'F' | 'U';
  birthYear?: number | null;
  /** Places of the person's life, the birthplace first. */
  places: string[];
}

const MAX_IDEAS = 8;
const CYRILLIC = /\p{Script=Cyrillic}/u;

/** The form a woman's father and brothers are written under; null when it is the same or cannot be told. */
export function masculineSurname(surname: string): string | null {
  const s = surname.trim();
  if (/[сц]кая$/i.test(s)) return s.replace(/ая$/i, 'ий');
  if (/(ов|ев|ёв|ин|ын)а$/i.test(s)) return s.slice(0, -1);
  if (/[sc]ka$/i.test(s) || /dzka$/i.test(s)) return `${s.slice(0, -1)}i`;
  return null;
}

/** "Любча, Новогрудский уезд, Минская губерния" → the two narrowest parts. */
const narrowest = (place: string) => place.split(',').map((p) => p.trim()).filter(Boolean).slice(0, 2);

/**
 * Searches worth making for one person, best first. Search engines find little
 * for a full name with all the details, so each asks for the surname, in one
 * of its spellings, with one thing more.
 */
export function searchIdeas({ names, sex, birthYear, places }: IdeaSubject): SearchIdea[] {
  const main = names.find((n) => n.surname.trim());
  if (!main) return [];
  const surname = main.surname.trim();
  const [first = '', ...rest] = main.given.trim().split(/\s+/);
  const wheres = [...new Set(places.flatMap(narrowest))].slice(0, 3);
  const cyrillic = CYRILLIC.test(surname);
  const query = (...parts: Array<string | number | null | undefined>) => parts.filter(Boolean).join(' ');
  const quoted = (s: string) => `"${s}"`;

  const ideas: SearchIdea[] = [
    { query: query(quoted(surname), first, birthYear, wheres[0]) },
    ...(rest.length > 0 ? [{ query: query(quoted(surname), first, ...rest) }] : []),
    ...wheres.map((w) => ({ query: query(quoted(surname), w) })),
  ];

  const known = new Set([surname.toLowerCase()]);
  const others: string[] = [];
  const add = (s: string | null) => {
    if (!s || known.has(s.toLowerCase())) return;
    known.add(s.toLowerCase());
    others.push(s);
  };
  if (sex === 'F') add(masculineSurname(surname));
  for (const n of names) add(n.surname.trim());
  ideas.push(...others.map((s) => ({ query: query(quoted(s), wheres[0] ?? first) })));

  // The forum is in Russian and answers only to a surname.
  const forum = cyrillic ? surname : others.find((s) => CYRILLIC.test(s));
  if (forum) ideas.splice(2, 0, { query: quoted(forum), sources: 'domain_search' });

  const seen = new Set<string>();
  return ideas
    .filter((i) => {
      const key = `${i.sources ?? ''}|${queryKey(i.query)}`;
      return !seen.has(key) && Boolean(seen.add(key));
    })
    .slice(0, MAX_IDEAS);
}
