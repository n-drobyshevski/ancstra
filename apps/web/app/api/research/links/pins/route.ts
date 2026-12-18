import { NextResponse } from 'next/server';
import { z } from 'zod/v3';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { researchLinkPins } from '@ancstra/db';
import { and, eq } from 'drizzle-orm';

const pinSchema = z.object({
  key: z.string().regex(/^(builtin|custom):[\w-]{1,100}$/),
  pinned: z.boolean(),
});

/**
 * Pin/unpin a link for the calling user. Idempotent. Pins are personal, so any
 * member (including viewers) may pin: permission is `tree:view`.
 */
export async function PUT(request: Request) {
  try {
    const { ctx, familyDb } = await withAuth('tree:view', request);

    const body = await request.json().catch(() => null);
    const parsed = pinSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const { key, pinned } = parsed.data;

    if (pinned) {
      await familyDb
        .insert(researchLinkPins)
        .values({ userId: ctx.userId, linkKey: key, createdAt: new Date().toISOString() })
        .onConflictDoNothing()
        .run();
    } else {
      await familyDb
        .delete(researchLinkPins)
        .where(and(eq(researchLinkPins.userId, ctx.userId), eq(researchLinkPins.linkKey, key)))
        .run();
    }
    return NextResponse.json({ key, pinned });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not an auth error */ }
    console.error('[research/links/pins PUT]', err);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}
