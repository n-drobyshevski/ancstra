import { relatedSets, unlinkedUnconfirmed } from '@ancstra/shared/unconfirmed';
import type { PersonListItem, TreeData } from '@ancstra/shared';
import { yearLabel } from './lifespan';

/** Who someone is recorded as related to, nearest first. */
export interface KnownRelatives {
  parents: PersonListItem[];
  partners: PersonListItem[];
  siblings: PersonListItem[];
  children: PersonListItem[];
}

export interface UnconfirmedPerson {
  person: PersonListItem;
  relatives: KnownRelatives;
}

/** People related to each other and to nobody confirmed. */
export interface UnlinkedFamily {
  /** The surnames most of them carry, two at most. */
  surnames: string[];
  years: { from: number; to: number } | null;
  members: UnconfirmedPerson[];
}

export interface UnconfirmedGroups {
  /** Unconfirmed, but a family link leads to someone confirmed: shown on the tree. */
  linked: UnconfirmedPerson[];
  /** Largest first. */
  families: UnlinkedFamily[];
  /** Related to nobody at all. */
  singles: UnconfirmedPerson[];
  total: number;
}

const yearOf = (date: string | null | undefined) => {
  const y = Number.parseInt(yearLabel(date ?? null)?.replace(/[~<>]/, '') ?? '', 10);
  return Number.isNaN(y) ? null : y;
};

const bySurname = (a: UnconfirmedPerson, b: UnconfirmedPerson) =>
  Number(!a.person.surname) - Number(!b.person.surname) ||
  a.person.surname.localeCompare(b.person.surname) ||
  a.person.givenName.localeCompare(b.person.givenName);

const byBirth = (a: UnconfirmedPerson, b: UnconfirmedPerson) =>
  (yearOf(a.person.birthDate) ?? Infinity) - (yearOf(b.person.birthDate) ?? Infinity) || bySurname(a, b);

function commonSurnames(members: UnconfirmedPerson[]): string[] {
  const counts = new Map<string, number>();
  for (const { person } of members) {
    const s = person.surname.trim();
    if (s) counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 2).map(([s]) => s);
}

/** Everyone unconfirmed, by whether and to whom they are linked. */
export function groupUnconfirmed(data: TreeData): UnconfirmedGroups {
  const byId = new Map(data.persons.map((p) => [p.id, p]));
  const relatives = new Map<string, Record<keyof KnownRelatives, Set<string>>>();
  const of = (id: string) => {
    let r = relatives.get(id);
    if (!r) relatives.set(id, (r = { parents: new Set(), partners: new Set(), siblings: new Set(), children: new Set() }));
    return r;
  };
  const kids = new Map<string, string[]>();
  for (const c of data.childLinks) {
    const list = kids.get(c.familyId);
    if (list) list.push(c.personId);
    else kids.set(c.familyId, [c.personId]);
  }
  for (const f of data.families) {
    const partners = [f.partner1Id, f.partner2Id].filter((id) => id != null);
    const children = kids.get(f.id) ?? [];
    for (const p of partners) {
      partners.forEach((o) => { if (o !== p) of(p).partners.add(o); });
      children.forEach((c) => { of(p).children.add(c); of(c).parents.add(p); });
    }
    for (const c of children) children.forEach((o) => { if (o !== c) of(c).siblings.add(o); });
  }
  const people = (ids: Set<string> | undefined) => [...(ids ?? [])].map((id) => byId.get(id)).filter((p) => p !== undefined);
  const entry = (person: PersonListItem): UnconfirmedPerson => {
    const r = relatives.get(person.id);
    return {
      person,
      relatives: {
        parents: people(r?.parents),
        partners: people(r?.partners),
        siblings: people(r?.siblings),
        children: people(r?.children),
      },
    };
  };

  const unlinked = unlinkedUnconfirmed(data);
  const linked = data.persons.filter((p) => p.unconfirmed && !unlinked.has(p.id)).map(entry).sort(bySurname);
  const families: UnlinkedFamily[] = [];
  const singles: UnconfirmedPerson[] = [];
  for (const ids of relatedSets(data)) {
    if (!unlinked.has(ids[0]!)) continue;
    const members = ids.map((id) => entry(byId.get(id)!));
    if (members.length === 1) {
      singles.push(members[0]!);
      continue;
    }
    const years = members
      .flatMap(({ person }) => [yearOf(person.birthDate), yearOf(person.deathDate)])
      .filter((y) => y !== null);
    families.push({
      surnames: commonSurnames(members),
      years: years.length > 0 ? { from: Math.min(...years), to: Math.max(...years) } : null,
      members: members.sort(byBirth),
    });
  }
  families.sort((a, b) => b.members.length - a.members.length || (a.surnames[0] ?? '\uffff').localeCompare(b.surnames[0] ?? '\uffff'));
  singles.sort(bySurname);
  return { linked, families, singles, total: linked.length + singles.length + families.reduce((n, f) => n + f.members.length, 0) };
}

/** Keeps the people whose name has every word of the query. A family stays whole when one member matches. */
export function searchUnconfirmed(groups: UnconfirmedGroups, query: string): UnconfirmedGroups {
  const fold = (s: string) => s.toLowerCase().replaceAll('ё', 'е');
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return groups;
  const has = ({ person }: UnconfirmedPerson) => {
    const name = fold(`${person.givenName} ${person.surname}`);
    return words.every((w) => name.includes(w));
  };
  const linked = groups.linked.filter(has);
  const families = groups.families.filter((f) => f.members.some(has));
  const singles = groups.singles.filter(has);
  return { linked, families, singles, total: linked.length + singles.length + families.reduce((n, f) => n + f.members.length, 0) };
}
