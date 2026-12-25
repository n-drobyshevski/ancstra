import { and, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { type Database, children, families, persons } from '@ancstra/db';
import {
  findFamiliesAsChild,
  findFamiliesAsPartner,
  linkChildToParent,
  softDeleteFamilyIfEmpty,
} from '@/lib/queries';
import { familyAwaitingParent, type FamilySlots } from './parent-slot';

type Slot = 'partner1Id' | 'partner2Id';

export interface AttachParentInput {
  parentId: string;
  childId: string;
  /** Set when the user picked "father" or "mother": then only this person
   *  becomes a parent. Without it (a line drawn between two cards) the children
   *  join the parent's existing family, spouse included. */
  role?: 'father' | 'mother';
  /** Which of the child's families gets the parent, when the caller knows. */
  familyId?: string;
  /** Siblings in that family who get the same parent. Default: all of them,
   *  except those who have a known parent in another family. */
  siblingIds?: string[];
}

export type AttachParentResult =
  | { ok: true; familyId: string; /** Children newly linked to the parent. */ childIds: string[] }
  | { ok: false; reason: 'cycle' | 'family-changed' };

/** Which of these children have a known parent in a family other than `familyId`. */
export async function withParentsElsewhere(
  db: Database,
  familyId: string,
  childIds: string[],
): Promise<Set<string>> {
  if (childIds.length === 0) return new Set();
  const rows = await db
    .selectDistinct({ id: children.personId })
    .from(children)
    .innerJoin(families, eq(families.id, children.familyId))
    .innerJoin(persons, or(eq(persons.id, families.partner1Id), eq(persons.id, families.partner2Id)))
    .where(and(
      inArray(children.personId, childIds),
      ne(families.id, familyId),
      isNull(families.deletedAt),
      isNull(persons.deletedAt),
    ))
    .all();
  return new Set(rows.map((r) => r.id));
}

/** Server-side lookup behind `familyAwaitingParent`. */
export async function findFamilyAwaitingParent(
  db: Database,
  childId: string,
  familyId?: string,
): Promise<FamilySlots | null> {
  const ids = await findFamiliesAsChild(db, childId);
  if (ids.length === 0) return null;

  const [rows, kids] = await Promise.all([
    db
      .select({ id: families.id, partner1Id: families.partner1Id, partner2Id: families.partner2Id })
      .from(families)
      .where(and(inArray(families.id, ids), isNull(families.deletedAt)))
      .orderBy(families.createdAt)
      .all(),
    db
      .select({ familyId: children.familyId, personId: children.personId })
      .from(children)
      .innerJoin(persons, eq(persons.id, children.personId))
      .where(and(inArray(children.familyId, ids), isNull(persons.deletedAt)))
      .all(),
  ]);

  const partnerIds = rows.flatMap((f) => [f.partner1Id, f.partner2Id]).filter((id) => id !== null);
  const known = new Set(
    partnerIds.length === 0
      ? []
      : (
          await db
            .select({ id: persons.id })
            .from(persons)
            .where(and(inArray(persons.id, partnerIds), isNull(persons.deletedAt)))
            .all()
        ).map((p) => p.id),
  );
  const ifKnown = (id: string | null) => (id && known.has(id) ? id : null);

  return familyAwaitingParent(
    rows.map((f) => ({
      id: f.id,
      partner1Id: ifKnown(f.partner1Id),
      partner2Id: ifKnown(f.partner2Id),
      childIds: kids.filter((k) => k.familyId === f.id).map((k) => k.personId),
    })),
    childId,
    familyId,
  );
}

/**
 * Add a parent to a child and, by default, to the siblings who share the
 * child's family.
 *
 * Siblings left out keep their current family. If no parent of that family is
 * known, the others stay in it as well: it is the only record that they are
 * siblings, and it goes once they all share the new parent. If one parent is
 * known, the others move to the family of both parents and everyone still
 * shares the first one.
 *
 * Run it in a transaction. The caller updates ancestor paths and summaries.
 */
export async function attachParent(
  db: Database,
  { parentId, childId, role, familyId, siblingIds }: AttachParentInput,
): Promise<AttachParentResult> {
  const current = await findFamilyAwaitingParent(db, childId, familyId);
  if (!current && familyId) return { ok: false, reason: 'family-changed' };

  let joining = [childId];
  if (current) {
    const elsewhere = siblingIds ? null : await withParentsElsewhere(db, current.id, current.childIds);
    joining = current.childIds.filter(
      (id) => id === childId || (elsewhere ? !elsewhere.has(id) : siblingIds!.includes(id)),
    );
  }

  const loop = joining.includes(parentId) || (
    await db.all(sql`
      SELECT 1 FROM ancestor_paths
      WHERE descendant_id = ${parentId}
        AND ancestor_id IN (${sql.join(joining.map((id) => sql`${id}`), sql`, `)})
      LIMIT 1
    `)
  ).length > 0;
  if (loop) return { ok: false, reason: 'cycle' };

  const slot: Slot = (role ? role === 'mother' : (await getSex(db, parentId)) === 'F')
    ? 'partner2Id'
    : 'partner1Id';

  if (!current) {
    const { familyId: id, childLinked } = await linkChildToParent(db, parentId, childId, slot, !!role);
    return { ok: true, familyId: id, childIds: childLinked ? [childId] : [] };
  }

  const otherSlot: Slot = slot === 'partner1Id' ? 'partner2Id' : 'partner1Id';
  const otherParentId = current.partner1Id ?? current.partner2Id;
  if (otherParentId === parentId) return { ok: true, familyId: current.id, childIds: [] };

  const everyone = joining.length === current.childIds.length;
  // The couple, or the parent alone, may already have a family record.
  const existingId = otherParentId
    ? await findCoupleFamily(db, parentId, otherParentId)
    : (await findFamiliesAsPartner(db, parentId, !!role))[0];

  if (!existingId && everyone) {
    await db.update(families)
      .set({
        [current[slot] ? otherSlot : slot]: parentId,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(families.id, current.id))
      .run();
    await dropRepeatedLinks(db, parentId, current.id, joining);
    return { ok: true, familyId: current.id, childIds: joining };
  }

  const targetId = existingId ?? crypto.randomUUID();
  if (!existingId) {
    await db.insert(families)
      .values({ id: targetId, [slot]: parentId, [otherSlot]: otherParentId })
      .run();
  }

  const swapSides =
    otherParentId !== null &&
    (current.partner1Id === otherParentId) !== (await isPartner1(db, targetId, otherParentId));
  const inTarget = new Set(
    (await db.select({ id: children.personId }).from(children).where(eq(children.familyId, targetId)).all())
      .map((c) => c.id),
  );
  // Nobody would be left with only the old record, so it can go.
  const emptied = current.childIds.every((id) => joining.includes(id) || inTarget.has(id));
  const leaving = emptied || otherParentId !== null;
  const links = await db.select().from(children).where(eq(children.familyId, current.id)).all();
  for (const link of links) {
    // An emptied family hands over deleted people too, so none is left behind.
    if (!emptied && !joining.includes(link.personId)) continue;
    if (inTarget.has(link.personId)) {
      if (leaving) await db.delete(children).where(eq(children.id, link.id)).run();
    } else if (leaving) {
      await db.update(children)
        .set({
          familyId: targetId,
          ...(swapSides && {
            relationshipToParent1: link.relationshipToParent2,
            relationshipToParent2: link.relationshipToParent1,
          }),
        })
        .where(eq(children.id, link.id))
        .run();
    } else {
      await db.insert(children)
        .values({ familyId: targetId, personId: link.personId, childOrder: link.childOrder })
        .run();
    }
  }
  if (leaving) await softDeleteFamilyIfEmpty(db, current.id);
  await dropRepeatedLinks(db, parentId, targetId, joining);

  return { ok: true, familyId: targetId, childIds: joining };
}

/** The children now have `parentId` through `keepId`; a record that lists them
 *  under this parent alone would only repeat that. */
async function dropRepeatedLinks(db: Database, parentId: string, keepId: string, childIds: string[]) {
  for (const id of await findFamiliesAsPartner(db, parentId, true)) {
    if (id === keepId) continue;
    const dropped = await db.delete(children)
      .where(and(eq(children.familyId, id), inArray(children.personId, childIds)))
      .returning({ id: children.id })
      .all();
    if (dropped.length > 0) await softDeleteFamilyIfEmpty(db, id);
  }
}

async function getSex(db: Database, personId: string) {
  const [row] = await db.select({ sex: persons.sex }).from(persons).where(eq(persons.id, personId)).all();
  return row?.sex;
}

async function findCoupleFamily(db: Database, a: string, b: string): Promise<string | undefined> {
  const [row] = await db
    .select({ id: families.id })
    .from(families)
    .where(and(
      isNull(families.deletedAt),
      or(
        and(eq(families.partner1Id, a), eq(families.partner2Id, b)),
        and(eq(families.partner1Id, b), eq(families.partner2Id, a)),
      ),
    ))
    .all();
  return row?.id;
}

async function isPartner1(db: Database, familyId: string, personId: string): Promise<boolean> {
  const [row] = await db
    .select({ partner1Id: families.partner1Id })
    .from(families)
    .where(eq(families.id, familyId))
    .all();
  return row?.partner1Id === personId;
}
