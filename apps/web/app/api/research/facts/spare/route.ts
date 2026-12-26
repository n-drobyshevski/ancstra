import { NextResponse } from 'next/server';
import { listSpareFacts } from '@ancstra/research';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';

/** Saved facts that are on no factsheet, for the "Add facts" dialog. */
export async function GET(request: Request) {
  try {
    const { familyDb } = await withAuth('ai:research', request);
    return NextResponse.json({ facts: await listSpareFacts(familyDb) });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not auth */ }
    console.error('[research/facts/spare GET]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
