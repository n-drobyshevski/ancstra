import { NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import {
  persons,
  addChildToFamily,
  removeChildFromFamily,
  refreshRelatedSummaries,
  refreshSummary,
} from '@ancstra/db';
import { and, eq, isNull } from 'drizzle-orm';
import { withAuth, handleAuthError, logAndInvalidate } from '@/lib/auth/api-guard';
import { linkChildToParent, softDeleteFamilyIfEmpty, TooManyParentsError } from '@/lib/queries';
import { z } from 'zod/v3';

const schema = z.object({
  parentId: z.string().min(1),
  childId: z.string().min(1),
});

export async function POST(request: Request) {
  try {
    const { ctx, familyDb, centralDb } = await withAuth('family:create', request);

    const body = await request.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const { parentId, childId } = parsed.data;

    // Validate both persons exist
    const [parent] = await familyDb
      .select({ id: persons.id })
      .from(persons)
      .where(and(eq(persons.id, parentId), isNull(persons.deletedAt)))
      .all();
    if (!parent) {
      return NextResponse.json({ error: 'Parent not found' }, { status: 404 });
    }

    const [child] = await familyDb
      .select({ id: persons.id })
      .from(persons)
      .where(and(eq(persons.id, childId), isNull(persons.deletedAt)))
      .all();
    if (!child) {
      return NextResponse.json({ error: 'Child not found' }, { status: 404 });
    }

    // The child's existing parent families decide where the link goes (see
    // linkChildToParent): a second parent joins the first one's couple family
    // rather than getting a separate single-parent family. Idempotent on
    // (parent, child) — re-dragging the same edge is a no-op.
    let result: Awaited<ReturnType<typeof linkChildToParent>>;
    try {
      result = await linkChildToParent(familyDb, parentId, childId);
    } catch (e) {
      if (e instanceof TooManyParentsError) {
        return NextResponse.json(
          { error: e.message, code: 'too_many_parents' },
          { status: 409 },
        );
      }
      throw e;
    }
    const { familyId, childLinked, movedFromFamilyId, slotFilledChildIds } = result;

    if (childLinked) {
      if (movedFromFamilyId) {
        // The old children row is gone and the new one exists; the re-walk
        // rebuilds the child's ancestor paths through the new family.
        await removeChildFromFamily(familyDb, movedFromFamilyId, childId);
        await softDeleteFamilyIfEmpty(familyDb, movedFromFamilyId);
      }
      const linked = slotFilledChildIds ?? [childId];
      for (const id of linked) {
        await addChildToFamily(familyDb, familyId, id);
        await refreshRelatedSummaries(familyDb, id);
      }
      await refreshSummary(familyDb, parentId);
    }

    revalidateTag('tree-data', { expire: 0 });
    revalidateTag('persons', { expire: 0 });
    await logAndInvalidate(centralDb, ctx, {
      action: 'relationship_added',
      entityType: 'family',
      entityId: familyId,
      summary: 'Created a parent-child relationship',
    });
    return NextResponse.json({ familyId, movedFromFamilyId: movedFromFamilyId ?? null }, { status: 201 });
  } catch (error) {
    return handleAuthError(error);
  }
}
