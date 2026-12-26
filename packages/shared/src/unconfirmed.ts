import type { ChildLink, FamilyRecord } from './types';

/**
 * "Unconfirmed" people: nobody has shown yet that they belong to this family.
 *
 * The mark sits on the person. Whether the tree shows them depends on their
 * links: an unconfirmed person counts as linked when a chain of partners,
 * parents, children or siblings leads to someone confirmed. Everyone else is
 * unlinked and stays off the tree until asked for.
 */

interface MarkedPerson {
  id: string;
  unconfirmed?: boolean;
}

type FamilyLink = Pick<FamilyRecord, 'id' | 'partner1Id' | 'partner2Id'>;
type ChildOf = Pick<ChildLink, 'familyId' | 'personId'>;

export interface RelatedTree {
  persons: readonly MarkedPerson[];
  families: readonly FamilyLink[];
  childLinks: readonly ChildOf[];
}

/**
 * Everyone, split into sets of people who are related to each other through
 * the families in the tree. A person without relatives is a set of one. Links
 * to people who are not in `persons` (deleted ones) are ignored.
 */
export function relatedSets(tree: RelatedTree): string[][] {
  const parent = new Map<string, string>(tree.persons.map((p) => [p.id, p.id]));
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    // Shorten the path so long chains stay fast.
    let at = id;
    while (at !== root) {
      const next = parent.get(at)!;
      parent.set(at, root);
      at = next;
    }
    return root;
  };
  const memberOf = new Map<string, string>();
  const families = new Set(tree.families.map((f) => f.id));
  const join = (familyId: string, personId: string | null) => {
    if (!personId || !parent.has(personId)) return;
    const other = memberOf.get(familyId);
    if (other === undefined) memberOf.set(familyId, personId);
    else parent.set(find(personId), find(other));
  };
  for (const f of tree.families) {
    join(f.id, f.partner1Id);
    join(f.id, f.partner2Id);
  }
  for (const c of tree.childLinks) if (families.has(c.familyId)) join(c.familyId, c.personId);

  const sets = new Map<string, string[]>();
  for (const p of tree.persons) {
    const root = find(p.id);
    const set = sets.get(root);
    if (set) set.push(p.id);
    else sets.set(root, [p.id]);
  }
  return [...sets.values()];
}

/**
 * Unconfirmed people with no link to anyone confirmed: the ones the tree
 * hides. Empty when nobody in the tree is confirmed, so a new tree never
 * opens blank.
 */
export function unlinkedUnconfirmed(tree: RelatedTree): Set<string> {
  const confirmed = new Set<string>();
  for (const p of tree.persons) if (!p.unconfirmed) confirmed.add(p.id);
  if (confirmed.size === 0 || confirmed.size === tree.persons.length) return new Set();
  const out = new Set<string>();
  for (const set of relatedSets(tree)) {
    if (!set.some((id) => confirmed.has(id))) for (const id of set) out.add(id);
  }
  return out;
}
