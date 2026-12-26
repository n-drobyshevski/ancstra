import { NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import { persons, refreshSummary, withFamilyTransaction } from '@ancstra/db';
import { eq, and, isNull } from 'drizzle-orm';
import { assemblePersonDetail } from '@/lib/queries';
import { deletePersons } from '@/lib/persons/bulk-delete';
import { updatePersonSchema } from '@/lib/validation';
import { applyPersonUpdate } from '@/lib/persons/update-person';
import { withAuth, handleAuthError, logAndInvalidate } from '@/lib/auth/api-guard';
import { treeChanged } from '@/lib/live/changed';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { familyDb } = await withAuth('tree:view', request);
    const { id } = await params;
    const person = await assemblePersonDetail(familyDb, id);
    if (!person) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json(person);
  } catch (error) {
    return handleAuthError(error);
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { ctx, familyDb, centralDb } = await withAuth('person:edit', request);

    const { id } = await params;
    const body = await request.json();
    const parsed = updatePersonSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const { version, base, ...fields } = parsed.data;

    // One transaction: the optimistic lock, the person, the name and the events.
    const result = await withFamilyTransaction(familyDb, (tx) =>
      applyPersonUpdate(tx, id, fields, { expectedVersion: version, base }),
    );
    if (result.status === 'not_found') {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    if (result.status === 'conflict') {
      const current = await assemblePersonDetail(familyDb, id);
      if (!current) return NextResponse.json({ error: 'Not found' }, { status: 404 });
      return NextResponse.json({ error: 'Conflict', fields: result.fields, current }, { status: 409 });
    }

    await refreshSummary(familyDb, id);
    const updated = await assemblePersonDetail(familyDb, id);
    revalidateTag(`person-${id}`, 'max');
    treeChanged(ctx.familyId, request);
    revalidateTag('persons-list', 'max');
    // Data quality counts leave out people who are unconfirmed.
    if (result.status === 'ok' && result.changed.includes('unconfirmed')) revalidateTag('quality', 'max');
    await logAndInvalidate(centralDb, ctx, {
      action: 'person_edited',
      entityType: 'person',
      entityId: id,
      summary: `Edited ${updated?.givenName ?? ''} ${updated?.surname ?? ''}`.trim() || 'Edited person',
    });
    return NextResponse.json(updated);
  } catch (error) {
    return handleAuthError(error);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { ctx, familyDb, centralDb } = await withAuth('person:delete', request);

    const { id } = await params;

    const [existing] = await familyDb
      .select()
      .from(persons)
      .where(and(eq(persons.id, id), isNull(persons.deletedAt)))
      .all();
    if (!existing) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    await deletePersons(familyDb, [id]);

    revalidateTag(`person-${id}`, 'max');
    treeChanged(ctx.familyId, request);
    revalidateTag('persons-list', 'max');
    revalidateTag('dashboard-stats', 'max');
    await logAndInvalidate(centralDb, ctx, {
      action: 'person_deleted',
      entityType: 'person',
      entityId: id,
      summary: 'Removed a person from the tree',
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    return handleAuthError(error);
  }
}
