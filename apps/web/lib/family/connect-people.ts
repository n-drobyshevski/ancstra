import {
  addChildToFamily, refreshRelatedSummaries, refreshSummary, removeChildFromFamily, type Database,
} from '@ancstra/db';
import type { ProposedRelation } from '@ancstra/research';
import {
  addSibling, findOrCreateFamilyByPartners, mergeSharedChildrenIntoCouple, softDeleteFamilyIfEmpty,
} from '@/lib/queries';
import { applyParentLinks, linkParent } from './link-parent';

/**
 * Add one relationship between two people of the tree, with the ancestor
 * paths and summaries that follow from it. For parent_child, `person1Id` is
 * the parent. `added` is false when the tree already said so.
 *
 * Only these two people are connected: siblings of the child and children of
 * one partner are left as they are. Throws ParentCycleError or
 * TooManyParentsError when the tree has no room for the parent.
 *
 * Run it in a transaction.
 */
export async function connectPeople(
  db: Database,
  { relation, person1Id, person2Id }: { relation: ProposedRelation; person1Id: string; person2Id: string },
): Promise<{ familyId: string; added: boolean }> {
  if (relation === 'parent_child') {
    const links = await linkParent(db, { parentId: person1Id, childId: person2Id, siblingIds: [] });
    await applyParentLinks(db, person1Id, links);
    const { familyId, childLinked } = links[0]!.result;
    return { familyId, added: childLinked };
  }

  if (relation === 'sibling') {
    const { familyId, alreadyLinked } = await addSibling(db, person1Id, person2Id);
    if (!alreadyLinked) {
      for (const id of [person1Id, person2Id]) await addChildToFamily(db, familyId, id);
      for (const id of [person1Id, person2Id]) await refreshRelatedSummaries(db, id);
    }
    return { familyId, added: !alreadyLinked };
  }

  const { familyId, created } = await findOrCreateFamilyByPartners(db, { partner1Id: person1Id, partner2Id: person2Id });
  // Children each partner was linked to separately belong to this couple.
  const merged = await mergeSharedChildrenIntoCouple(db, familyId);
  for (const childId of merged.movedChildIds) {
    await removeChildFromFamily(db, familyId, childId);
    await addChildToFamily(db, familyId, childId);
    await refreshRelatedSummaries(db, childId);
  }
  for (const id of merged.sourceFamilyIds) await softDeleteFamilyIfEmpty(db, id);
  await refreshSummary(db, person1Id);
  await refreshSummary(db, person2Id);
  return { familyId, added: created };
}
