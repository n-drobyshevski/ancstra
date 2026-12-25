import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { children, families, persons, type Database } from '@ancstra/db';
import {
  TooManyParentsError,
  applyChildLink,
  findCoupleFamily,
  linkChildToParent,
  softDeleteFamilyIfEmpty,
  type LinkChildResult,
} from '@/lib/queries';

/** The parent is a descendant of (or the same person as) one of the children. */
export class ParentCycleError extends Error {
  constructor() {
    super('This person is a descendant of the child, so they cannot be a parent');
    this.name = 'ParentCycleError';
  }
}

export interface SiblingGroup {
  familyId: string;
  /** No parents, or one. */
  parentIds: string[];
  /** Everyone in the family except the person asked about. */
  siblingIds: string[];
  /** Those of `siblingIds` who already have another parent of their own, so
   *  they should not get a new one without being asked about. */
  withOwnParents: Set<string>;
}

async function parentsOf(db: Database, childIds: string[]): Promise<Map<string, Set<string>>> {
  const out = new Map(childIds.map((id) => [id, new Set<string>()]));
  if (childIds.length === 0) return out;
  const rows = await db
    .select({ childId: children.personId, p1: families.partner1Id, p2: families.partner2Id })
    .from(children)
    .innerJoin(families, eq(families.id, children.familyId))
    .where(and(inArray(children.personId, childIds), isNull(families.deletedAt)))
    .all();
  for (const r of rows) for (const p of [r.p1, r.p2]) if (p) out.get(r.childId)!.add(p);
  return out;
}

/**
 * The family a new parent of `childId` would join, and who else is in it. A
 * family with one known parent comes before one with none, because the new
 * parent completes it. `familyId` asks about one specific family. Null when
 * the child has no family with a parent missing.
 */
export async function findSiblingGroup(
  db: Database,
  childId: string,
  familyId?: string,
): Promise<SiblingGroup | null> {
  const open = (
    await db
      .select({ id: families.id, p1: families.partner1Id, p2: families.partner2Id })
      .from(children)
      .innerJoin(families, eq(families.id, children.familyId))
      .where(and(eq(children.personId, childId), isNull(families.deletedAt)))
      .orderBy(families.createdAt)
      .all()
  ).filter((f) => !(f.p1 && f.p2) && (!familyId || f.id === familyId));
  const family = open.find((f) => f.p1 || f.p2) ?? open[0];
  if (!family) return null;

  const parentIds = [family.p1, family.p2].filter((id) => id !== null);
  const siblingIds = (
    await db
      .select({ id: children.personId })
      .from(children)
      .innerJoin(persons, eq(persons.id, children.personId))
      .where(and(eq(children.familyId, family.id), isNull(persons.deletedAt)))
      .all()
  ).map((c) => c.id).filter((id) => id !== childId);
  const parents = await parentsOf(db, siblingIds);
  return {
    familyId: family.id,
    parentIds,
    siblingIds,
    withOwnParents: new Set(siblingIds.filter((id) => parents.get(id)!.size > parentIds.length)),
  };
}

export interface LinkParentInput {
  parentId: string;
  childId: string;
  /** Siblings who get the same parent. When left out: all of them if no parent
   *  is known (siblings share parents), except those who have parents of their
   *  own; nobody if one parent is known. */
  siblingIds?: string[];
  /** Which of the child's families the siblings come from. */
  familyId?: string;
}

export interface ParentLink {
  childId: string;
  result: LinkChildResult;
}

/**
 * Add a parent to a child and to chosen siblings.
 *
 * Someone left out stays a sibling. If no parent was known, the family without
 * parents is the only record of that, so it is kept until everyone in it has
 * this parent. If one parent was known, that parent still joins them.
 *
 * Run it in a transaction, then pass the links to `applyParentLinks`.
 */
export async function linkParent(db: Database, input: LinkParentInput): Promise<ParentLink[]> {
  const links = await linkEach(db, input);
  await dropSettledGroups(db, input.parentId, links.map((l) => l.childId));
  return links;
}

async function linkEach(
  db: Database,
  { parentId, childId, siblingIds, familyId }: LinkParentInput,
): Promise<ParentLink[]> {
  const group = await findSiblingGroup(db, childId, familyId);
  const noParentKnown = group?.parentIds.length === 0;
  const chosen = (group?.siblingIds ?? []).filter((id) =>
    siblingIds ? siblingIds.includes(id) : noParentKnown && !group!.withOwnParents.has(id),
  );
  const joining = [childId, ...chosen];
  await assertNoCycle(db, parentId, joining);

  const parents = await parentsOf(db, joining);
  const everyone = !!group && chosen.length === group.siblingIds.length;
  const someHaveOwn = !!group && joining.some((id) => parents.get(id)!.size > group.parentIds.length);

  // One parent known and all siblings get the second: complete the family
  // instead of moving everyone to a new one.
  if (group && group.parentIds.length === 1 && chosen.length > 0 && everyone && !someHaveOwn
    && group.parentIds[0] !== parentId && !(await findCoupleFamily(db, group.parentIds[0]!, parentId))) {
    const [family] = await db.select().from(families).where(eq(families.id, group.familyId)).all();
    await db.update(families)
      .set({
        ...(family!.partner1Id ? { partner2Id: parentId } : { partner1Id: parentId }),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(families.id, group.familyId))
      .run();
    return [{ childId, result: { familyId: group.familyId, childLinked: true, slotFilledChildIds: joining } }];
  }

  const links: ParentLink[] = [];
  const throughFamily = async (id: string) => {
    links.push({ childId: id, result: await linkChildToParent(db, parentId, id) });
  };

  if (!group || !noParentKnown || (everyone && !someHaveOwn)) {
    // `linkChildToParent` gives a family without parents to all its children.
    for (const id of noParentKnown ? [childId] : joining) await throughFamily(id);
    return links;
  }

  // Part of the group: they get a family with this parent and also stay in
  // the group's record.
  const target = await familyForGroup(db, parentId, [childId, ...group.siblingIds]);
  for (const id of joining) {
    const known = parents.get(id)!;
    if (known.has(parentId)) {
      links.push({ childId: id, result: { familyId: target, childLinked: false } });
      continue;
    }
    if (known.size >= 2) throw new TooManyParentsError();
    if (known.size === 1) {
      await throughFamily(id);
      continue;
    }
    await db.insert(children).values({ familyId: target, personId: id }).onConflictDoNothing().run();
    links.push({ childId: id, result: { familyId: target, childLinked: true } });
  }
  return links;
}

/** A family without parents says only that its children are siblings. Once
 *  they all have this parent, that repeats what the tree already knows. */
async function dropSettledGroups(db: Database, parentId: string, childIds: string[]) {
  const groups = await db
    .selectDistinct({ id: families.id })
    .from(families)
    .innerJoin(children, eq(children.familyId, families.id))
    .where(and(
      inArray(children.personId, childIds),
      isNull(families.partner1Id),
      isNull(families.partner2Id),
      isNull(families.deletedAt),
    ))
    .all();
  for (const { id } of groups) {
    const members = await db.select({ id: children.personId }).from(children).where(eq(children.familyId, id)).all();
    const parents = await parentsOf(db, members.map((m) => m.id));
    if (![...parents.values()].every((p) => p.has(parentId))) continue;
    await db.delete(children).where(eq(children.familyId, id)).run();
    await softDeleteFamilyIfEmpty(db, id);
  }
}

/** Ancestor paths and summaries for the result of `linkParent`. */
export async function applyParentLinks(db: Database, parentId: string, links: ParentLink[]): Promise<void> {
  for (const { childId, result } of links) await applyChildLink(db, result, parentId, childId);
}

async function assertNoCycle(db: Database, parentId: string, childIds: string[]) {
  const loop = childIds.includes(parentId) || (
    await db.all(sql`
      SELECT 1 FROM ancestor_paths
      WHERE descendant_id = ${parentId}
        AND ancestor_id IN (${sql.join(childIds.map((id) => sql`${id}`), sql`, `)})
      LIMIT 1
    `)
  ).length > 0;
  if (loop) throw new ParentCycleError();
}

/** The parent's family that already holds someone of the group, else the one
 *  where they are the only parent, else a new one. Never one with a spouse and
 *  nobody of the group: that would add the spouse as a parent unasked. */
async function familyForGroup(db: Database, parentId: string, groupIds: string[]): Promise<string> {
  const own = await db
    .select({ id: families.id, p1: families.partner1Id, p2: families.partner2Id })
    .from(families)
    .where(and(isNull(families.deletedAt), or(eq(families.partner1Id, parentId), eq(families.partner2Id, parentId))))
    .orderBy(families.createdAt)
    .all();
  if (own.length > 0) {
    const [shared] = await db
      .select({ id: children.familyId })
      .from(children)
      .where(and(inArray(children.familyId, own.map((f) => f.id)), inArray(children.personId, groupIds)))
      .all();
    const alone = own.find((f) => !f.p1 || !f.p2);
    if (shared ?? alone) return (shared ?? alone)!.id;
  }
  const id = crypto.randomUUID();
  await db.insert(families).values({ id, partner1Id: parentId }).run();
  return id;
}
