import { NextResponse } from 'next/server';
import { persons, addChildToFamily, refreshRelatedSummaries, refreshSummary, type Database } from '@ancstra/db';
import { and, eq, isNull } from 'drizzle-orm';
import { withAuth, handleAuthError, logAndInvalidate } from '@/lib/auth/api-guard';
import { attachParent } from '@/lib/family/attach-parent';
import { z } from 'zod/v3';
import { expireTags } from '@/lib/cache/expire-tags';

const schema = z.object({
  parentId: z.string().min(1),
  childId: z.string().min(1),
  role: z.enum(['father', 'mother']).optional(),
  /** The child's family that gets the parent. Default: one with a free slot. */
  familyId: z.string().min(1).optional(),
  /** Siblings in that family who get the same parent. Default: all. */
  siblingIds: z.array(z.string().min(1)).optional(),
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

    const { parentId, childId, role, familyId: requestedFamilyId, siblingIds } = parsed.data;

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

    // Idempotent on (parent, child) — re-dragging the same edge is a no-op.
    const result = await familyDb.transaction((tx) =>
      attachParent(tx as unknown as Database, {
        parentId, childId, role, familyId: requestedFamilyId, siblingIds,
      }),
    );
    if (!result.ok) {
      return result.reason === 'cycle'
        ? NextResponse.json({ error: 'A person cannot be their own ancestor' }, { status: 400 })
        : NextResponse.json({ error: 'The parents of these siblings have changed. Refresh and try again.' }, { status: 409 });
    }
    const { familyId, childIds } = result;

    if (childIds.length > 0) {
      // Post-transaction: update closure table and summaries
      for (const id of childIds) {
        await addChildToFamily(familyDb, familyId, id);
        await refreshRelatedSummaries(familyDb, id);
      }
      await refreshSummary(familyDb, parentId);
    }

    expireTags('tree-data', 'persons');
    await logAndInvalidate(centralDb, ctx, {
      action: 'relationship_added',
      entityType: 'family',
      entityId: familyId,
      summary: childIds.length > 1
        ? `Added a parent to ${childIds.length} siblings`
        : 'Created a parent-child relationship',
    });
    return NextResponse.json({ familyId, childIds }, { status: 201 });
  } catch (error) {
    return handleAuthError(error);
  }
}
