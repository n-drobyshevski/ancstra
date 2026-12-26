import { and, asc, inArray, sql } from 'drizzle-orm';
import { factsheetLinks, factsheets } from '@ancstra/db';
import type { Database } from '@ancstra/db';
import { PROPOSAL_FACTSHEET_IDS } from './relationship-proposals';

/**
 * A link between two people. People already in the tree go by their person id,
 * the others by the id of the factsheet they will be created from.
 */
export interface FamilyLink {
  from: string;
  to: string;
  relationshipType: string;
}

/** A family that is in the tree now. */
export interface TreeFamily {
  id: string;
  partner1: string | null;
  partner2: string | null;
  children: string[];
}

export interface PlannedChild {
  person: string;
  /** The one-parent family in the tree that holds the child now. */
  from: string | null;
}

export interface PlannedFamily {
  /** The family in the tree to use; null to create one. */
  id: string | null;
  /** Null when only the children are known: siblings whose parents nobody has found. */
  partner1: string | null;
  partner2: string | null;
  /** Set when the family in the tree has one parent and this person joins as the other. */
  joins: string | null;
  children: PlannedChild[];
}

/** Each child's linked parents, in link order and without repeats. */
function parentsByChild(links: readonly FamilyLink[]): Map<string, string[]> {
  const parents = new Map<string, string[]>();
  for (const { from: parent, to: child, relationshipType } of links) {
    if (relationshipType !== 'parent_child' || parent === child) continue;
    const known = parents.get(child) ?? [];
    if (!known.includes(parent)) known.push(parent);
    parents.set(child, known);
  }
  return parents;
}

const partnersOf = (f: TreeFamily) => [f.partner1, f.partner2].filter((p) => p !== null);

/** Each child's parents in the tree, and the one-parent family that names each of them. */
function parentsInTree(tree: readonly TreeFamily[]): Map<string, Map<string, string | null>> {
  const parents = new Map<string, Map<string, string | null>>();
  for (const family of tree) {
    const partners = partnersOf(family);
    for (const child of family.children) {
      const known = parents.get(child) ?? new Map<string, string | null>();
      for (const p of partners) if (!known.has(p)) known.set(p, partners.length === 1 ? family.id : null);
      parents.set(child, known);
    }
  }
  return parents;
}

/** Everyone connected through sibling links, one list per group. */
function siblingGroups(links: readonly FamilyLink[]): string[][] {
  const groups = new Map<string, Set<string>>();
  for (const { from, to, relationshipType } of links) {
    if (relationshipType !== 'sibling' || from === to) continue;
    const joined = new Set([from, to, ...(groups.get(from) ?? []), ...(groups.get(to) ?? [])]);
    for (const id of joined) groups.set(id, joined);
  }
  return [...new Set(groups.values())].map((g) => [...g]);
}

/**
 * The families a group of linked people stands for, and what is missing from
 * the tree for that. All links are read before any family is decided, so the
 * result does not depend on the order in which they were made:
 *
 *  - every couple gets one family, however often the two are linked;
 *  - a child linked to two parents goes into those two parents' family, also
 *    when the parents are not linked to each other;
 *  - a child linked to one parent goes into the family of that parent and
 *    their spouse if there is exactly one possible other parent. With several,
 *    picking one would be a guess, so the child is linked to the known parent
 *    only;
 *  - siblings share one family: that of the only parents known among them, or
 *    one without parents. Someone whose own parents are known stays there.
 *
 * `tree` holds the families of those already in the tree. They are used where
 * they fit; a child in it who gains a second parent moves from the one-parent
 * family to the couple's, and siblings who are not linked stay as they are.
 *
 * A `partner` link counts as a couple, like `spouse`. Expects links without
 * `groupBlockers`.
 */
export function planClusterFamilies(links: readonly FamilyLink[], tree: readonly TreeFamily[] = []): PlannedFamily[] {
  interface Draft extends PlannedFamily { spouses: boolean }
  const couples = new Map<string, Draft>();
  const alone = new Map<string, Draft>();
  const couple = (a: string, b: string, spouses: boolean) => {
    const key = [a, b].sort().join('|');
    let family = couples.get(key);
    if (!family) {
      family = { id: null, partner1: a, partner2: b, joins: null, children: [], spouses };
      couples.set(key, family);
    }
    return family;
  };
  const single = (parent: string) => {
    let family = alone.get(parent);
    if (!family) {
      family = { id: null, partner1: parent, partner2: null, joins: null, children: [], spouses: false };
      alone.set(parent, family);
    }
    return family;
  };

  for (const family of tree) {
    const [a, b] = partnersOf(family);
    if (!a) continue;
    const known = b ? couple(a, b, true) : single(a);
    known.id ??= family.id;
  }
  for (const { from, to, relationshipType } of links) {
    if ((relationshipType === 'spouse' || relationshipType === 'partner') && from !== to) couple(from, to, true);
  }

  const inTree = parentsInTree(tree);
  const oneParent: Array<[child: string, parent: string]> = [];
  for (const [child, linked] of parentsByChild(links)) {
    const known = inTree.get(child) ?? new Map<string, string | null>();
    const added = linked.filter((p) => !known.has(p));
    if (added.length === 0) continue;
    const [first, second] = [...known.keys(), ...added];
    if (second) couple(first, second, false).children.push({ person: child, from: known.get(first) ?? null });
    else oneParent.push([child, first]);
  }
  // Only now is every possible other parent known.
  for (const [child, parent] of oneParent) {
    const candidates = [...couples.values()].filter((f) => f.partner1 === parent || f.partner2 === parent);
    const family = candidates.length === 1 && candidates[0].spouses ? candidates[0] : single(parent);
    family.children.push({ person: child, from: null });
  }

  const familyOf = new Map<string, Draft>();
  const place = (child: string, family: Draft) => { if (!familyOf.has(child)) familyOf.set(child, family); };
  for (const family of [...couples.values(), ...alone.values()]) for (const c of family.children) place(c.person, family);
  for (const both of [true, false]) {
    for (const family of tree) {
      const [a, b] = partnersOf(family);
      if (a && Boolean(b) === both) for (const child of family.children) place(child, b ? couple(a, b, true) : single(a));
    }
  }
  const parentless: Draft[] = [];
  for (const group of siblingGroups(links)) {
    const rest = group.filter((id) => !familyOf.has(id));
    const families = new Set(group.flatMap((id) => familyOf.get(id) ?? []));
    if (families.size === 1) {
      for (const person of rest) [...families][0].children.push({ person, from: null });
      continue;
    }
    const known = tree.find((t) => partnersOf(t).length === 0 && t.children.some((c) => rest.includes(c)));
    const added = rest.filter((id) => !known?.children.includes(id));
    if (added.length > (known ? 0 : 1)) {
      parentless.push({
        id: known?.id ?? null, partner1: null, partner2: null, joins: null, spouses: false,
        children: added.map((person) => ({ person, from: null })),
      });
    }
  }

  // A one-parent family whose children all gain the same second parent becomes
  // the couple's family, with everything recorded about it.
  const taken = new Set<string>();
  for (const family of couples.values()) {
    if (family.id) continue;
    const whole = tree.find((t) =>
      partnersOf(t).length === 1 && !taken.has(t.id) && t.children.length > 0
      && t.children.every((c) => family.children.some((k) => k.person === c && k.from === t.id)));
    if (!whole) continue;
    taken.add(whole.id);
    family.id = whole.id;
    family.joins = partnersOf(whole)[0] === family.partner1 ? family.partner2 : family.partner1;
  }

  return [...couples.values(), ...alone.values(), ...parentless]
    .filter((f) => !f.id || f.children.length > 0)
    .map(({ id, partner1, partner2, joins, children }) => ({ id, partner1, partner2, joins, children }));
}

/** What a group of linked factsheets looks like next to the tree. */
export interface PromotionGroup {
  /** The factsheets to create people from. */
  toCreate: string[];
  /** Links between the group's people, oldest first. */
  links: FamilyLink[];
  /** Every family of those already in the tree. */
  tree: TreeFamily[];
  /** Pairs of those already in the tree, ancestor first. */
  descent: Array<[ancestor: string, descendant: string]>;
  titles: Map<string, string>;
}

const idList = (ids: readonly string[]) => sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;

/**
 * Reads a group before it is promoted. A factsheet that already has a person
 * stands for that person. Dismissed factsheets and relationship proposals are
 * left out, and so are those whose person was deleted from the tree.
 */
export async function loadPromotionGroup(db: Database, factsheetIds: readonly string[]): Promise<PromotionGroup> {
  const sheets = await db.all<{ id: string; title: string; status: string; person: string | null }>(sql`
    SELECT f.id, f.title, f.status, p.id AS person
    FROM factsheets f
    LEFT JOIN persons p ON p.id = f.promoted_person_id AND p.deleted_at IS NULL
    WHERE f.id IN ${idList(factsheetIds)} AND f.id NOT IN (${PROPOSAL_FACTSHEET_IDS})`);

  const toCreate: string[] = [];
  const nodes = new Map<string, string>();
  const titles = new Map<string, string>();
  for (const sheet of sheets) {
    const inTree = sheet.status === 'promoted' || sheet.status === 'merged';
    if (sheet.status === 'dismissed' || (inTree && !sheet.person)) continue;
    const node = inTree ? sheet.person! : sheet.id;
    if (!inTree) toCreate.push(sheet.id);
    nodes.set(sheet.id, node);
    if (!titles.has(node)) titles.set(node, sheet.title);
  }

  const ids = [...nodes.keys()];
  const rows = await db
    .select({ from: factsheetLinks.fromFactsheetId, to: factsheetLinks.toFactsheetId, relationshipType: factsheetLinks.relationshipType })
    .from(factsheetLinks)
    .where(and(inArray(factsheetLinks.fromFactsheetId, ids), inArray(factsheetLinks.toFactsheetId, ids)))
    .orderBy(asc(factsheetLinks.createdAt), asc(factsheetLinks.id))
    .all();
  const links = rows.map((l) => ({ ...l, from: nodes.get(l.from)!, to: nodes.get(l.to)! }));

  const created = new Set(toCreate);
  const people = [...new Set(nodes.values())].filter((n) => !created.has(n));
  if (people.length === 0) return { toCreate, links, tree: [], descent: [], titles };

  const families = await db.all<{ id: string; partner1: string | null; partner2: string | null }>(sql`
    SELECT id, partner1_id AS partner1, partner2_id AS partner2 FROM families
    WHERE deleted_at IS NULL AND (
      partner1_id IN ${idList(people)} OR partner2_id IN ${idList(people)}
      OR id IN (SELECT family_id FROM children WHERE person_id IN ${idList(people)})
    )
    ORDER BY created_at, id`);
  const kids = await db.all<{ family: string; person: string }>(sql`
    SELECT family_id AS family, person_id AS person FROM children WHERE family_id IN ${idList(families.map((f) => f.id))}`);
  const descent = await db.all<{ ancestor: string; descendant: string }>(sql`
    WITH RECURSIVE up(start, id) AS (
      SELECT value, value FROM json_each(${JSON.stringify(people)})
      UNION
      SELECT up.start, p.id FROM up
      JOIN children c ON c.person_id = up.id
      JOIN families f ON f.id = c.family_id AND f.deleted_at IS NULL
      JOIN persons p ON p.id IN (f.partner1_id, f.partner2_id)
    )
    SELECT id AS ancestor, start AS descendant FROM up WHERE id <> start AND id IN ${idList(people)}`);

  return {
    toCreate,
    links,
    tree: families.map((f) => ({ ...f, children: kids.filter((k) => k.family === f.id).map((k) => k.person) })),
    descent: descent.map((d) => [d.ancestor, d.descendant]),
    titles,
  };
}

/** Everyone who would become their own ancestor (or stands between two who would). */
function inCircle(edges: Array<[string, string]>): Set<string> {
  for (;;) {
    const from = new Set(edges.map(([a]) => a));
    const to = new Set(edges.map(([, b]) => b));
    const rest = edges.filter(([a, b]) => to.has(a) && from.has(b));
    if (rest.length === edges.length) return new Set(rest.flat());
    edges = rest;
  }
}

/** Why links cannot become a family. People go by the title of their factsheet. */
export type LinkProblem =
  /** `parents` are the linked parents who are too many next to the `inTree` ones. */
  | { kind: 'parents'; child: string; parents: string[]; inTree: number }
  | { kind: 'circle'; people: string[] };

/** Why the group cannot become a family as it is linked now; empty when it can. */
export function linkProblems({ links, tree, descent, titles }: PromotionGroup): LinkProblem[] {
  const names = (ids: Iterable<string>) => [...ids].map((id) => titles.get(id) ?? id);
  const problems: LinkProblem[] = [];

  const inTree = parentsInTree(tree);
  const edges = [...descent];
  for (const [child, linked] of parentsByChild(links)) {
    for (const parent of linked) edges.push([parent, child]);
    const known = inTree.get(child)?.size ?? 0;
    const added = linked.filter((p) => !inTree.get(child)?.has(p));
    if (added.length === 0 || known + added.length <= 2) continue;
    problems.push({ kind: 'parents', child: names([child])[0], parents: names(known === 0 ? linked : added), inTree: known });
  }
  // A sibling link or a parent's spouse gives a child parents that no link names.
  for (const { partner1, partner2, children } of planClusterFamilies(links, tree)) {
    for (const { person } of children) for (const p of [partner1, partner2]) if (p) edges.push([p, person]);
  }

  const circle = inCircle(edges);
  if (circle.size > 0) problems.push({ kind: 'circle', people: names(circle) });
  return problems;
}

/** `linkProblems` in words, for the connector and the log. */
export function groupBlockers(group: PromotionGroup): string[] {
  const list = (names: string[]) => names.map((n) => `"${n}"`).join(', ');
  return linkProblems(group).map((p) => {
    if (p.kind === 'circle') {
      return `The parent links between ${list(p.people)} form a circle, so someone would be their own ancestor. Remove the wrong link.`;
    }
    return p.inTree === 0
      ? `"${p.child}" is linked to ${p.parents.length} parents (${list(p.parents)}). Remove the wrong links so that at most two remain.`
      : `"${p.child}" already has ${p.inTree === 1 ? 'one parent' : 'two parents'} in the tree, and the links add ${list(p.parents)}. Remove the wrong links, or correct the parents in the tree first.`;
  });
}

/** `groupBlockers` for the given factsheets. */
export async function clusterFamilyBlockers(db: Database, factsheetIds: readonly string[]): Promise<string[]> {
  return groupBlockers(await loadPromotionGroup(db, factsheetIds));
}

/** Thrown by `promoteFactsheetCluster` before anything is written. */
export class ClusterFamilyError extends Error {
  constructor(readonly blockers: string[]) {
    super(blockers.join(' '));
    this.name = 'ClusterFamilyError';
  }
}
