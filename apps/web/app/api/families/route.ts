import { NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import {
  persons,
  families,
  refreshSummary,
  refreshRelatedSummaries,
  addChildToFamily,
  removeChildFromFamily,
} from '@ancstra/db';
import { and, eq, isNull } from 'drizzle-orm';
import { createFamilySchema } from '@/lib/validation';
import { withAuth, handleAuthError, logAndInvalidate } from '@/lib/auth/api-guard';
import {
  findOrCreateFamilyByPartners,
  mergeSharedChildrenIntoCouple,
  childrenWithOnlyParent,
  softDeleteFamilyIfEmpty,
} from '@/lib/queries';

export async function POST(request: Request) {
  try {
    const { ctx, familyDb, centralDb } = await withAuth('family:create', request);

    const body = await request.json();
    const parsed = createFamilySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const data = parsed.data;

    // Check that provided person(s) exist and aren't soft-deleted
    if (data.partner1Id) {
      const [p1] = await familyDb
        .select({ id: persons.id })
        .from(persons)
        .where(and(eq(persons.id, data.partner1Id), isNull(persons.deletedAt)))
        .all();
      if (!p1) {
        return NextResponse.json({ error: 'Not found' }, { status: 404 });
      }
    }

    if (data.partner2Id) {
      const [p2] = await familyDb
        .select({ id: persons.id })
        .from(persons)
        .where(and(eq(persons.id, data.partner2Id), isNull(persons.deletedAt)))
        .all();
      if (!p2) {
        return NextResponse.json({ error: 'Not found' }, { status: 404 });
      }
    }

    // Idempotent dedup: returns existing family for an already-known pair, or
    // any family already listing the named partner for single-parent inserts.
    // Prevents the "create family" UI flow from minting a fresh row each call.
    const { familyId, created } = await findOrCreateFamilyByPartners(familyDb, {
      partner1Id: data.partner1Id ?? null,
      partner2Id: data.partner2Id ?? null,
      relationshipType: data.relationshipType ?? 'unknown',
    });

    // Children each parent was linked to separately belong to this couple.
    const merged = data.partner1Id && data.partner2Id
      ? await mergeSharedChildrenIntoCouple(familyDb, familyId)
      : { movedChildIds: [] as string[], sourceFamilyIds: [] as string[] };
    for (const childId of merged.movedChildIds) {
      // Old rows are already gone; one re-walk per child rebuilds its paths
      // through the couple family.
      await removeChildFromFamily(familyDb, familyId, childId);
      await addChildToFamily(familyDb, familyId, childId);
      await refreshRelatedSummaries(familyDb, childId);
    }
    for (const src of merged.sourceFamilyIds) {
      await softDeleteFamilyIfEmpty(familyDb, src);
    }

    const [familyRow] = await familyDb
      .select()
      .from(families)
      .where(eq(families.id, familyId))
      .all();

    if (created || merged.movedChildIds.length > 0) {
      if (data.partner1Id) await refreshSummary(familyDb, data.partner1Id);
      if (data.partner2Id) await refreshSummary(familyDb, data.partner2Id);
      revalidateTag('tree-data', { expire: 0 });
      revalidateTag('persons', { expire: 0 });
      await logAndInvalidate(centralDb, ctx, {
        action: 'relationship_added',
        entityType: 'family',
        entityId: familyId,
        summary: 'Added a family relationship',
        metadata: { relationshipType: data.relationshipType },
      });
    }
    // Children either partner has with no other parent: the client offers to
    // make the other partner their parent too.
    const loneChildren = data.partner1Id && data.partner2Id
      ? [
          { parentId: data.partner1Id, partnerId: data.partner2Id, childIds: await childrenWithOnlyParent(familyDb, data.partner1Id) },
          { parentId: data.partner2Id, partnerId: data.partner1Id, childIds: await childrenWithOnlyParent(familyDb, data.partner2Id) },
        ].filter((g) => g.childIds.length > 0)
      : [];

    return NextResponse.json({ ...familyRow, loneChildren }, { status: created ? 201 : 200 });
  } catch (error) {
    return handleAuthError(error);
  }
}
