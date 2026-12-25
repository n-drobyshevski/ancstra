/** A family record reduced to what decides where a new parent goes. Partners
 *  who are deleted or not visible count as unknown, i.e. `null`. */
export interface FamilySlots {
  id: string;
  partner1Id: string | null;
  partner2Id: string | null;
  childIds: string[];
}

/**
 * The family of `childId` that a newly added parent joins: one with a parent
 * still unknown. A family with one known parent comes first, because adding the
 * second parent completes it. `familyId` picks a specific one.
 *
 * Returns null when the child has no such family.
 */
export function familyAwaitingParent(
  families: FamilySlots[],
  childId: string,
  familyId?: string,
): FamilySlots | null {
  const open = families.filter(
    (f) =>
      f.childIds.includes(childId) &&
      !(f.partner1Id && f.partner2Id) &&
      (!familyId || f.id === familyId),
  );
  return open.find((f) => f.partner1Id || f.partner2Id) ?? open[0] ?? null;
}
