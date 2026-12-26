import { NextResponse } from 'next/server';
import { z } from 'zod/v3';
import { batchDismissFactsheets } from '@ancstra/research';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { researchChanged } from '@/lib/cache/research-changed';
import { treeChanged } from '@/lib/live/changed';

const bodySchema = z.object({
  action: z.literal('dismiss'),
  factsheetIds: z.array(z.string().min(1)).min(1).max(500),
});

/** Dismiss several open factsheets. Ones already in the tree are left alone; `dismissed` lists the rest. */
export async function POST(request: Request) {
  try {
    const { familyDb, ctx } = await withAuth('ai:research', request);
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'action "dismiss" and factsheetIds are required' }, { status: 400 });
    }
    const dismissed = await batchDismissFactsheets(familyDb, parsed.data.factsheetIds);
    researchChanged({ factsheets: dismissed });
    // Open relationship proposals are drawn on the tree.
    treeChanged(ctx.familyId, request);
    return NextResponse.json({ dismissed });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not auth */ }
    console.error('[factsheets-batch POST]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
