import { NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import { events, refreshLiving, refreshSummary } from '@ancstra/db';
import { eq } from 'drizzle-orm';
import { updateEventSchema } from '@/lib/validation';
import { dateFieldsFromText, parseDateToSort } from '@ancstra/shared';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { treeChanged } from '@/lib/live/changed';

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { ctx, familyDb } = await withAuth('event:edit', request);

    const { id } = await params;
    const body = await request.json();
    const parsed = updateEventSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    // Check event exists
    const [existing] = await familyDb
      .select()
      .from(events)
      .where(eq(events.id, id))
      .all();
    if (!existing) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const data = parsed.data;
    const now = new Date().toISOString();

    const updates: Record<string, unknown> = { updatedAt: now };

    if (data.eventType !== undefined) updates.eventType = data.eventType;
    if (data.placeText !== undefined) updates.placeText = data.placeText;
    if (data.description !== undefined) updates.description = data.description;
    if (data.dateModifier !== undefined) updates.dateModifier = data.dateModifier;

    if (data.dateOriginal !== undefined) {
      updates.dateOriginal = data.dateOriginal;
      updates.dateSort = data.dateOriginal
        ? parseDateToSort(data.dateOriginal)
        : null;
      // The qualifier typed in the date wins over a stale or default modifier.
      const typed = dateFieldsFromText(data.dateOriginal).dateModifier;
      if (typed && typed !== 'exact') updates.dateModifier = typed;
      else if (data.dateModifier === undefined) updates.dateModifier = typed ?? 'exact';
    }

    if (data.dateEndOriginal !== undefined) {
      updates.dateEndSort = data.dateEndOriginal
        ? parseDateToSort(data.dateEndOriginal)
        : null;
    }

    await familyDb.update(events).set(updates).where(eq(events.id, id)).run();

    const [updated] = await familyDb
      .select()
      .from(events)
      .where(eq(events.id, id))
      .all();

    if (existing.personId) {
      await refreshSummary(familyDb, existing.personId);
    } else {
      await refreshLiving(familyDb);
    }
    treeChanged(ctx.familyId, request);
    revalidateTag('persons-list', 'max');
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
    const { ctx, familyDb } = await withAuth('event:edit', request);

    const { id } = await params;

    // Check event exists
    const [existing] = await familyDb
      .select()
      .from(events)
      .where(eq(events.id, id))
      .all();
    if (!existing) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    await familyDb.delete(events).where(eq(events.id, id)).run();

    if (existing.personId) {
      await refreshSummary(familyDb, existing.personId);
    } else {
      await refreshLiving(familyDb);
    }
    treeChanged(ctx.familyId, request);
    revalidateTag('persons-list', 'max');
    return NextResponse.json({ success: true });
  } catch (error) {
    return handleAuthError(error);
  }
}
