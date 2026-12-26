import { NextResponse } from 'next/server';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { researchChanged } from '@/lib/cache/research-changed';
import { treeChanged } from '@/lib/live/changed';
import {
  addEvent, deleteFactsheet, getFactsheet, isFactsheetPromotable, isRelationshipProposal, updateFactsheet,
} from '@ancstra/research';
import { z } from 'zod/v3';
import { getActiveThreadIdFromCookies } from '@/lib/research/active-thread-server';

// `promoted` and `merged` come from the promote route, which also writes the person.
const putSchema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  notes: z.string().max(20_000).optional(),
  status: z.enum(['draft', 'ready', 'dismissed']).optional(),
});

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { familyDb } = await withAuth('ai:research', request);
    const { id } = await params;

    const result = await getFactsheet(familyDb, id);
    if (!result) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    return NextResponse.json(result);
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not auth */ }
    console.error('[factsheets/[id] GET]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { familyDb, ctx } = await withAuth('ai:research', request);
    const { id } = await params;
    const parsed = putSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'title, notes or status (draft, ready, dismissed) expected' }, { status: 400 });
    }
    const { status } = parsed.data;
    const current = await getFactsheet(familyDb, id);
    if (!current) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    if (status && status !== current.status) {
      if (current.status === 'promoted' || current.status === 'merged') {
        return NextResponse.json({ error: 'The factsheet is already in the tree', code: 'in_tree' }, { status: 409 });
      }
      if (current.status === 'dismissed') {
        return NextResponse.json({ error: 'Restore the factsheet first', code: 'dismissed' }, { status: 409 });
      }
      if (status === 'ready') {
        const { promotable, blockers } = await isFactsheetPromotable(familyDb, id);
        if (!promotable) return NextResponse.json({ error: blockers.join('; '), code: 'not_ready', blockers }, { status: 422 });
      }
    }

    const result = await updateFactsheet(familyDb, id, parsed.data);
    if (status === 'dismissed' && current.status !== 'dismissed') {
      const threadId = (await getActiveThreadIdFromCookies(ctx.familyId)) ?? current.createdThreadId;
      if (threadId) {
        await addEvent(familyDb, {
          threadId, factsheetId: id, eventType: 'note_added', actorId: ctx.userId,
          payload: { kind: 'factsheet_dismissed', previousStatus: current.status },
        });
      }
    }

    researchChanged({ factsheets: [id] });
    // Open relationship proposals are drawn on the tree.
    if (status && (await isRelationshipProposal(familyDb, id))) treeChanged(ctx.familyId, request);

    return NextResponse.json(result);
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not auth */ }
    console.error('[factsheets/[id] PUT]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { familyDb } = await withAuth('ai:research', request);
    const { id } = await params;

    await deleteFactsheet(familyDb, id);

    researchChanged({ factsheets: [id] });

    return NextResponse.json({ success: true });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not auth */ }
    console.error('[factsheets/[id] DELETE]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
