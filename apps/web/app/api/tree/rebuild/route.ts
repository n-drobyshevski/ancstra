import { NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import { rebuildClosureTable, rebuildAllSummaries } from '@ancstra/db';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { treeChanged } from '@/lib/live/changed';

export async function POST(request: Request) {
  try {
    const { ctx, familyDb } = await withAuth('settings:manage', request);
    await rebuildClosureTable(familyDb);
    await rebuildAllSummaries(familyDb);
    treeChanged(ctx.familyId, request);
    revalidateTag('dashboard-stats', 'max');
    return NextResponse.json({ success: true, message: 'Closure table and summaries rebuilt' });
  } catch (error) {
    console.error('[tree/rebuild] error:', error);
    return handleAuthError(error);
  }
}
