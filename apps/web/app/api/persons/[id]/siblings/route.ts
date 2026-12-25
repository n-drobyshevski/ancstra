import { NextResponse } from 'next/server';
import { z } from 'zod/v3';
import { persons, addChildToFamily, refreshRelatedSummaries } from '@ancstra/db';
import { and, eq, isNull } from 'drizzle-orm';
import { addSibling, getPersonListItemsBatch } from '@/lib/queries';
import { findFamilyAwaitingParent, withParentsElsewhere } from '@/lib/family/attach-parent';
import { withAuth, handleAuthError, logAndInvalidate } from '@/lib/auth/api-guard';
import { expireTags } from '@/lib/cache/expire-tags';

const addSiblingSchema = z.object({
  siblingId: z.string().min(1, 'siblingId is required'),
});

/**
 * Siblings who would get the same parent if one were added to this person:
 * `{ familyId, siblings }`, with `familyId: null` when there is no family with a
 * parent missing. `?familyId=` asks about one specific family. A sibling with
 * `hasParent` already has a known parent in another family.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { familyDb } = await withAuth('tree:view', request);
    const { id: personId } = await params;
    const requested = new URL(request.url).searchParams.get('familyId') ?? undefined;

    const family = await findFamilyAwaitingParent(familyDb, personId, requested);
    const siblingIds = family?.childIds.filter((id) => id !== personId) ?? [];
    const [people, elsewhere] = await Promise.all([
      getPersonListItemsBatch(familyDb, siblingIds),
      family ? withParentsElsewhere(familyDb, family.id, siblingIds) : new Set<string>(),
    ]);
    return NextResponse.json({
      familyId: family?.id ?? null,
      siblings: siblingIds
        .map((id) => people.get(id))
        .filter((p) => p !== undefined)
        .map((p) => ({ ...p, hasParent: elsewhere.has(p.id) })),
    });
  } catch (error) {
    return handleAuthError(error);
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { ctx, familyDb, centralDb } = await withAuth('family:create', request);

    const { id: personId } = await params;
    const body = await request.json();
    const parsed = addSiblingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', issues: parsed.error.issues },
        { status: 400 }
      );
    }
    const { siblingId } = parsed.data;

    if (siblingId === personId) {
      return NextResponse.json(
        { error: 'Cannot link a person as their own sibling' },
        { status: 400 }
      );
    }

    const [target] = await familyDb
      .select({ id: persons.id })
      .from(persons)
      .where(and(eq(persons.id, personId), isNull(persons.deletedAt)))
      .all();
    if (!target) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const [sibling] = await familyDb
      .select({ id: persons.id })
      .from(persons)
      .where(and(eq(persons.id, siblingId), isNull(persons.deletedAt)))
      .all();
    if (!sibling) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const { familyId, alreadyLinked } = await addSibling(familyDb, personId, siblingId);

    if (alreadyLinked) {
      return NextResponse.json(
        { error: 'Already linked as sibling', familyId },
        { status: 409 }
      );
    }

    // Update closure table for both children (target may have been freshly
    // added to an unknown-parents family; siblings are always newly linked).
    await addChildToFamily(familyDb, familyId, personId);
    await addChildToFamily(familyDb, familyId, siblingId);
    await refreshRelatedSummaries(familyDb, siblingId);
    await refreshRelatedSummaries(familyDb, personId);

    expireTags('tree-data', 'persons');
    await logAndInvalidate(centralDb, ctx, {
      action: 'relationship_added',
      entityType: 'family',
      entityId: familyId,
      summary: 'Added a sibling relationship',
    });

    return NextResponse.json({ familyId }, { status: 201 });
  } catch (error) {
    return handleAuthError(error);
  }
}
