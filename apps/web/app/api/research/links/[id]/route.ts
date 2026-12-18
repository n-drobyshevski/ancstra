import { NextResponse } from 'next/server';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { researchLinks, researchLinkPins } from '@ancstra/db';
import { eq } from 'drizzle-orm';
import { updateLinkSchema } from '../schema';

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { familyDb } = await withAuth('ai:research', request);
    const { id } = await params;

    const body = await request.json().catch(() => null);
    const parsed = updateLinkSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const [existing] = await familyDb
      .select()
      .from(researchLinks)
      .where(eq(researchLinks.id, id))
      .all();
    if (!existing) {
      return NextResponse.json({ error: 'Link not found' }, { status: 404 });
    }

    const data = parsed.data;
    const updates: Partial<typeof researchLinks.$inferInsert> = {
      updatedAt: new Date().toISOString(),
    };
    if (data.name !== undefined) updates.name = data.name;
    if (data.urlTemplate !== undefined) updates.urlTemplate = data.urlTemplate;
    if (data.region !== undefined) updates.region = data.region;
    if (data.category !== undefined) updates.category = data.category;
    if (data.notes !== undefined) updates.notes = data.notes || null;

    const [updated] = await familyDb
      .update(researchLinks)
      .set(updates)
      .where(eq(researchLinks.id, id))
      .returning()
      .all();

    return NextResponse.json(updated);
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not an auth error */ }
    console.error('[research/links/[id] PATCH]', err);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { familyDb } = await withAuth('ai:research', request);
    const { id } = await params;

    const [existing] = await familyDb
      .select()
      .from(researchLinks)
      .where(eq(researchLinks.id, id))
      .all();
    if (!existing) {
      return NextResponse.json({ error: 'Link not found' }, { status: 404 });
    }

    await familyDb.delete(researchLinks).where(eq(researchLinks.id, id)).run();
    // No FK (built-in keys aren't rows), so remove everyone's pins for this link here.
    await familyDb.delete(researchLinkPins).where(eq(researchLinkPins.linkKey, `custom:${id}`)).run();
    return NextResponse.json({ success: true });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not an auth error */ }
    console.error('[research/links/[id] DELETE]', err);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}
