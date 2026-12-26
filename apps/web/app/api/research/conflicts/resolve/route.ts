import { NextResponse } from 'next/server';
import { z } from 'zod/v3';
import { FactsDoNotMatchError, acceptPersonFact, addEvent } from '@ancstra/research';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { researchChanged } from '@/lib/cache/research-changed';
import { getActiveThreadIdFromCookies } from '@/lib/research/active-thread-server';

const bodySchema = z.object({
  acceptedFactId: z.string().min(1),
  rejectedFactIds: z.array(z.string().min(1)).min(1).max(100),
});

/** Keep one of the disagreeing facts about a person and set the others aside. */
export async function POST(request: Request) {
  try {
    const { familyDb, ctx } = await withAuth('ai:research', request);
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'acceptedFactId and rejectedFactIds are required' }, { status: 400 });
    }
    const { acceptedFactId, rejectedFactIds } = parsed.data;
    const { personId } = await acceptPersonFact(familyDb, acceptedFactId, rejectedFactIds);

    const threadId = await getActiveThreadIdFromCookies(ctx.familyId);
    if (threadId) {
      await addEvent(familyDb, {
        threadId, eventType: 'conflict_resolved', actorId: ctx.userId, personId, researchFactId: acceptedFactId,
        payload: { acceptedFactId, rejectedFactIds },
      });
    }
    researchChanged({ thread: threadId });
    return NextResponse.json({ success: true });
  } catch (err) {
    if (err instanceof FactsDoNotMatchError) {
      return NextResponse.json({ error: err.message, code: 'facts_do_not_match' }, { status: 409 });
    }
    try { return handleAuthError(err); } catch { /* not an auth error */ }
    console.error('[research/conflicts/resolve POST]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
