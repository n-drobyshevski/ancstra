import { NextResponse } from 'next/server';
import { z } from 'zod/v3';
import { ProposalClosedError, declineRelationshipProposal, isRelationshipProposal, reopenRelationshipProposal } from '@ancstra/research';
import { withAuth, handleAuthError, logAndInvalidate } from '@/lib/auth/api-guard';
import { researchChanged } from '@/lib/cache/research-changed';
import { ParentCycleError } from '@/lib/family/link-parent';
import { treeChanged } from '@/lib/live/changed';
import { TooManyParentsError } from '@/lib/queries';
import { ProposalPersonMissingError, acceptRelationshipProposal } from '@/lib/research/accept-relationship';
import { getActiveThreadIdFromCookies } from '@/lib/research/active-thread-server';

const bodySchema = z.object({ decision: z.enum(['accept', 'decline', 'reopen']) });

/**
 * Decide on a relationship proposal: `accept` adds the relationship to the
 * tree, `decline` sets the proposal aside, `reopen` takes a decline back.
 * A refused decision answers with `code`, which the page turns into text.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: factsheetId } = await params;
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'decision must be accept, decline or reopen' }, { status: 400 });
    }
    const { decision } = parsed.data;
    const { ctx, familyDb, centralDb } = await withAuth(decision === 'accept' ? 'family:create' : 'ai:research', request);
    const threadId = await getActiveThreadIdFromCookies(ctx.familyId);

    if (decision !== 'accept') {
      if (!(await isRelationshipProposal(familyDb, factsheetId))) return notFound();
      const decide = decision === 'decline' ? declineRelationshipProposal : reopenRelationshipProposal;
      await decide(familyDb, { factsheetId, actorId: ctx.userId, threadId });
      researchChanged({ factsheets: [factsheetId], thread: threadId });
      // The tree draws open proposals as dashed lines.
      treeChanged(ctx.familyId, request);
      return NextResponse.json({ decision });
    }

    const result = await acceptRelationshipProposal(familyDb, { factsheetId, actorId: ctx.userId, threadId });
    if (!result) return notFound();
    researchChanged({ factsheets: [factsheetId], thread: threadId });
    treeChanged(ctx.familyId, request);
    await logAndInvalidate(centralDb, ctx, {
      action: 'relationship_added',
      entityType: 'family',
      entityId: result.familyId,
      summary: 'Accepted a relationship found in research',
      metadata: { relation: result.proposal.relation, factsheetId },
    });
    return NextResponse.json({ decision, familyId: result.familyId, added: result.added });
  } catch (err) {
    if (err instanceof ProposalClosedError) return refuse('closed', err);
    if (err instanceof ProposalPersonMissingError) return refuse('person_missing', err);
    if (err instanceof ParentCycleError) return refuse('cycle', err);
    if (err instanceof TooManyParentsError) return refuse('too_many_parents', err);
    return handleAuthError(err);
  }
}

const notFound = () => NextResponse.json({ error: 'No such relationship proposal' }, { status: 404 });
const refuse = (code: string, err: Error) => NextResponse.json({ error: err.message, code }, { status: 409 });
