import { NextResponse } from 'next/server';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { researchLinks, researchLinkPins } from '@ancstra/db';
import { hasPermission } from '@ancstra/auth';
import { asc, eq, sql } from 'drizzle-orm';
import { createLinkSchema } from './schema';

/** Read: any family member. Response includes `canEdit` (hide write controls) and the caller's `pins`. */
export async function GET(request: Request) {
  try {
    const { ctx, familyDb } = await withAuth('tree:view', request);
    const links = await familyDb
      .select()
      .from(researchLinks)
      .orderBy(asc(researchLinks.name))
      .all();
    const pinRows = await familyDb
      .select({ linkKey: researchLinkPins.linkKey })
      .from(researchLinkPins)
      .where(eq(researchLinkPins.userId, ctx.userId))
      .orderBy(asc(researchLinkPins.createdAt), sql`rowid`)
      .all();
    return NextResponse.json({
      links,
      canEdit: hasPermission(ctx.role, 'ai:research'),
      pins: pinRows.map((r) => r.linkKey),
    });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not an auth error */ }
    console.error('[research/links GET]', err);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const { ctx, familyDb } = await withAuth('ai:research', request);

    const body = await request.json().catch(() => null);
    const parsed = createLinkSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const now = new Date().toISOString();
    const [created] = await familyDb
      .insert(researchLinks)
      .values({
        ...parsed.data,
        notes: parsed.data.notes || null,
        createdBy: ctx.userId,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .all();

    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not an auth error */ }
    console.error('[research/links POST]', err);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}
