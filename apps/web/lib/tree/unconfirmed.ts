import { relatedSets, unlinkedUnconfirmed } from '@ancstra/shared/unconfirmed';
import type { PersonListItem, RuledOutPerson, TreeData } from '@ancstra/shared';
import type { ProposedRelationshipForCanvas } from '@/lib/queries';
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

/** What the suggested person would be to the other one. */
export type SuggestedRelation = 'parent' | 'partner' | 'sibling' | 'child';

export interface SuggestedLink {
  /** The proposal's id. */
  id: string;
  person: UnconfirmedPerson;
  relation: SuggestedRelation;
  reason: string;
}

/** Links proposed to one person, whom the family knows better than those suggested. */
export interface SuggestedFamily {
  to: PersonListItem;
  links: SuggestedLink[];
}

export interface UnconfirmedGroups {
  /** Somebody proposed a link that isn't in the tree yet. Most links first. */
  suggested: SuggestedFamily[];
  /** Unconfirmed, but a family link leads to someone confirmed: shown on the tree. */
  linked: UnconfirmedPerson[];
  /** Largest first. */
  families: UnlinkedFamily[];
  /** Related to nobody at all, and nothing is suggested for them. */
  singles: UnconfirmedPerson[];
  /** Everyone unconfirmed, each counted once. */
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

const NAMED: Record<ProposedRelationshipForCanvas['relationshipType'], [SuggestedRelation, SuggestedRelation, keyof KnownRelatives]> = {
  // What person1 is to person2, the other way round, and where the tree would list person2.
  parent_child: ['parent', 'child', 'children'],
  partner: ['partner', 'partner', 'partners'],
  sibling: ['sibling', 'sibling', 'siblings'],
};

/** Everyone unconfirmed, by whether and to whom they are linked. */
export function groupUnconfirmed(data: TreeData, proposals: readonly ProposedRelationshipForCanvas[] = []): UnconfirmedGroups {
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

  // The one the family knows better is who the other is suggested to.
  const standing = (p: PersonListItem) => (!p.unconfirmed ? 2 : unlinked.has(p.id) ? 0 : 1);
  const suggestions = new Map<string, SuggestedFamily>();
  const suggestedIds = new Set<string>();
  for (const proposal of proposals) {
    const first = byId.get(proposal.person1Id);
    const second = byId.get(proposal.person2Id);
    if (!first || !second || (!first.unconfirmed && !second.unconfirmed)) continue;
    const [firstIs, secondIs, listed] = NAMED[proposal.relationshipType];
    if (relatives.get(first.id)?.[listed].has(second.id)) continue;
    const toFirst = standing(first) >= standing(second);
    const to = toFirst ? first : second;
    const person = toFirst ? second : first;
    const group = suggestions.get(to.id) ?? { to, links: [] };
    suggestions.set(to.id, group);
    group.links.push({ id: proposal.id, person: entry(person), relation: toFirst ? secondIs : firstIs, reason: proposal.reason });
    suggestedIds.add(person.id);
  }
  const suggested = [...suggestions.values()].sort((a, b) => b.links.length - a.links.length);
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
  const total = linked.length + singles.length + families.reduce((n, f) => n + f.members.length, 0);
  families.sort((a, b) => b.members.length - a.members.length || (a.surnames[0] ?? '\uffff').localeCompare(b.surnames[0] ?? '\uffff'));
  singles.sort(bySurname);
  return { suggested, linked, families, singles: singles.filter((s) => !suggestedIds.has(s.person.id)), total };
}

const fold = (s: string) => s.toLowerCase().replaceAll('ё', 'е');

/** Whether a name has every word of the query. */
export function nameMatcher(query: string): (p: { givenName: string; surname: string }) => boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return (p) => {
    const name = fold(`${p.givenName} ${p.surname}`);
    return words.every((w) => name.includes(w));
  };
}

/** People ruled out together with the same reason, so that a whole family takes one row. */
export interface RuledOutGroup {
  reason: string | null;
  people: RuledOutPerson[];
}

export function groupRuledOut(people: readonly RuledOutPerson[]): RuledOutGroup[] {
  const groups = new Map<string, RuledOutGroup>();
  for (const p of people) {
    const key = `${p.ruledOutAt}|${p.reason ?? ''}`;
    const group = groups.get(key);
    if (group) group.people.push(p);
    else groups.set(key, { reason: p.reason, people: [p] });
  }
  return [...groups.values()];
}

/**
 * Keeps the people whose name has every word of the query. A family stays
 * whole when one member matches, and so do links suggested to a match.
 */
export function searchUnconfirmed(groups: UnconfirmedGroups, query: string): UnconfirmedGroups {
  if (!query.trim()) return groups;
  const matches = nameMatcher(query);
  const has = ({ person }: UnconfirmedPerson) => matches(person);
  const suggested = groups.suggested.flatMap((g) => {
    const links = matches(g.to) ? g.links : g.links.filter((l) => has(l.person));
    return links.length > 0 ? [{ ...g, links }] : [];
  });
  const linked = groups.linked.filter(has);
  const families = groups.families.filter((f) => f.members.some(has));
  const singles = groups.singles.filter(has);
  const found = new Set([
    ...suggested.flatMap((g) => g.links.map((l) => l.person.person.id)),
    ...linked.map((p) => p.person.id),
    ...families.flatMap((f) => f.members.map((m) => m.person.id)),
    ...singles.map((p) => p.person.id),
  ]);
  return { suggested, linked, families, singles, total: found.size };
}
