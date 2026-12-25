import { NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import { persons, withFamilyTransaction } from '@ancstra/db';
import { and, eq, isNull } from 'drizzle-orm';
import { withAuth, handleAuthError, logAndInvalidate } from '@/lib/auth/api-guard';
import { TooManyParentsError } from '@/lib/queries';
import { applyParentLinks, linkParent, ParentCycleError, type ParentLink } from '@/lib/family/link-parent';
import { z } from 'zod/v3';

const schema = z.object({
  parentId: z.string().min(1),
  childId: z.string().min(1),
  /** Siblings who get the same parent; see `linkParent` for the default. */
  siblingIds: z.array(z.string().min(1)).max(100).optional(),
  /** The family those siblings share with the child. */
  familyId: z.string().min(1).optional(),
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

    const { parentId, childId, siblingIds, familyId: groupId } = parsed.data;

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
    // linkParent): a second parent joins the first one's couple family
    // rather than getting a separate single-parent family. Idempotent on
    // (parent, child) — re-dragging the same edge is a no-op.
    let links: ParentLink[];
    try {
      links = await withFamilyTransaction(familyDb, (tx) =>
        linkParent(tx, { parentId, childId, siblingIds, familyId: groupId }),
      );
    } catch (e) {
      if (e instanceof ParentCycleError) {
        return NextResponse.json({ error: e.message, code: 'cycle' }, { status: 400 });
      }
      if (e instanceof TooManyParentsError) {
        return NextResponse.json(
          { error: e.message, code: 'too_many_parents' },
          { status: 409 },
        );
      }
      throw e;
    }
    const { familyId, movedFromFamilyId } = links[0]!.result;
    await applyParentLinks(familyDb, parentId, links);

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
