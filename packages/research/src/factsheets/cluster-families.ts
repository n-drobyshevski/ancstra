import { and, asc, inArray } from 'drizzle-orm';
import { factsheetLinks, factsheets } from '@ancstra/db';
import type { Database } from '@ancstra/db';

/** The part of a `factsheet_links` row that decides who belongs to which family. */
export interface ClusterLink {
  fromFactsheetId: string;
  toFactsheetId: string;
  relationshipType: string;
}

/** One `families` row to create, with factsheet ids in place of person ids. */
export interface PlannedFamily {
  partner1: string;
  partner2: string | null;
  children: string[];
}

/** Each child's parents, both in link order and without repeats. */
function parentsByChild(links: readonly ClusterLink[]): Map<string, string[]> {
  const parents = new Map<string, string[]>();
  for (const link of links) {
    // For parent_child, from is the parent and to is the child.
    const { fromFactsheetId: parent, toFactsheetId: child } = link;
    if (link.relationshipType !== 'parent_child' || parent === child) continue;
    const known = parents.get(child) ?? [];
    if (!known.includes(parent)) known.push(parent);
    parents.set(child, known);
  }
  return parents;
}

/**
 * The families a group of linked factsheets stands for. All of the group's
 * links are read before any family is decided, so the result does not depend
 * on the order in which they were made:
 *
 *  - every couple gets one family, however often the two are linked;
 *  - a child linked to two parents goes into those two parents' family, also
 *    when the parents are not linked to each other;
 *  - a child linked to one parent goes into the family of that parent and
 *    their spouse if the group holds exactly one possible other parent.
 *    With several, picking one would be a guess, so the child is linked to
 *    the known parent only.
 *
 * Expects at most two parents per child (see `clusterFamilyBlockers`).
 * `partner` and `sibling` links create no rows.
 */
export function planClusterFamilies(links: readonly ClusterLink[]): PlannedFamily[] {
  const couples = new Map<string, PlannedFamily & { spouses: boolean }>();
  const couple = (a: string, b: string, spouses: boolean) => {
    const key = [a, b].sort().join('|');
    let family = couples.get(key);
    if (!family) {
      family = { partner1: a, partner2: b, children: [], spouses };
      couples.set(key, family);
    }
    return family;
  };

  for (const link of links) {
    if (link.relationshipType !== 'spouse' || link.fromFactsheetId === link.toFactsheetId) continue;
    couple(link.fromFactsheetId, link.toFactsheetId, true);
  }

  const parents = parentsByChild(links);
  for (const [child, [first, second]] of parents) {
    if (second) couple(first, second, false).children.push(child);
  }

  // Only now is every possible other parent known.
  const alone = new Map<string, PlannedFamily>();
  for (const [child, [parent, second]] of parents) {
    if (second) continue;
    const candidates = [...couples.values()].filter((f) => f.partner1 === parent || f.partner2 === parent);
    if (candidates.length === 1 && candidates[0].spouses) {
      candidates[0].children.push(child);
      continue;
    }
    const family = alone.get(parent) ?? { partner1: parent, partner2: null, children: [] };
    family.children.push(child);
    alone.set(parent, family);
  }

  return [...couples.values(), ...alone.values()].map(({ partner1, partner2, children }) => ({ partner1, partner2, children }));
}

/** The links between the given factsheets, oldest first. */
export async function getClusterLinks(db: Database, factsheetIds: readonly string[]): Promise<ClusterLink[]> {
  const ids = [...factsheetIds];
  return db
    .select({
      fromFactsheetId: factsheetLinks.fromFactsheetId,
      toFactsheetId: factsheetLinks.toFactsheetId,
      relationshipType: factsheetLinks.relationshipType,
    })
    .from(factsheetLinks)
    .where(and(inArray(factsheetLinks.fromFactsheetId, ids), inArray(factsheetLinks.toFactsheetId, ids)))
    .orderBy(asc(factsheetLinks.createdAt), asc(factsheetLinks.id))
    .all();
}

/** Why these factsheets cannot become a family as they are linked now; empty when they can. */
export async function clusterFamilyBlockers(db: Database, factsheetIds: readonly string[]): Promise<string[]> {
  const parents = parentsByChild(await getClusterLinks(db, factsheetIds));
  const crowded = [...parents].filter(([, p]) => p.length > 2);
  if (crowded.length === 0) return [];
  const rows = await db
    .select({ id: factsheets.id, title: factsheets.title })
    .from(factsheets)
    .where(inArray(factsheets.id, [...new Set(crowded.flatMap(([child, p]) => [child, ...p]))]))
    .all();
  const title = new Map(rows.map((r) => [r.id, `"${r.title}"`]));
  return crowded.map(([child, p]) =>
    `${title.get(child)} is linked to ${p.length} parents (${p.map((id) => title.get(id)).join(', ')}). Remove the wrong links so that at most two remain.`,
  );
}

/** Thrown by `promoteFactsheetCluster` before anything is written. */
export class ClusterFamilyError extends Error {
  constructor(readonly blockers: string[]) {
    super(blockers.join(' '));
    this.name = 'ClusterFamilyError';
  }
}
