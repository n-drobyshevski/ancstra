import { NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import { sql } from 'drizzle-orm';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { disputeFact, disputeMessage, FactDisputeError, requireReason, ReasonRequiredError } from '@ancstra/research';
import { getActiveThreadIdFromCookies } from '@/lib/research/active-thread-server';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { familyDb, ctx } = await withAuth('ai:research', request);
    const { id: factId } = await params;
    const body = await request.json().catch(() => ({}));
    const reason = requireReason(body, 'fact-dispute');
    const threadId = await getActiveThreadIdFromCookies(ctx.familyId);

    let factsheetId: string | null = null;
    await familyDb.run(sql`BEGIN IMMEDIATE`);
    try {
      ({ factsheetId } = await disputeFact(familyDb, { factId, reason, actorId: ctx.userId, threadId }));
      await familyDb.run(sql`COMMIT`);
    } catch (err) {
      await familyDb.run(sql`ROLLBACK`);
      throw err;
    }

    revalidateTag('factsheets-list', 'max');
    if (factsheetId) revalidateTag(`factsheet-${factsheetId}`, 'max');
    revalidateTag('inbox-count', 'max');

    return NextResponse.json({ success: true });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not auth */ }
    if (err instanceof FactDisputeError) {
      if (err.code === 'not-found') return NextResponse.json({ error: 'not-found' }, { status: 404 });
      const body: Record<string, string> = { error: err.code };
      if (err.code === 'confidence-unknown') body.message = disputeMessage(err.code);
      return NextResponse.json(body, { status: 400 });
    }
    if (err instanceof ReasonRequiredError) {
      return NextResponse.json({ error: 'reason-required', message: err.message }, { status: 400 });
    }
    console.error('[research/facts/[id]/dispute POST]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
