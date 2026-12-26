import { NextResponse } from 'next/server';
import { listPersonConflicts } from '@ancstra/research';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';

/** Points on which saved facts about one person disagree, each with all its facts. */
export async function GET(request: Request) {
  try {
    const { familyDb } = await withAuth('ai:research', request);
    const personId = new URL(request.url).searchParams.get('personId');
    if (!personId) {
      return NextResponse.json({ error: 'personId query parameter is required' }, { status: 400 });
    }
    const conflicts = await listPersonConflicts(familyDb, personId);
    return NextResponse.json({ conflicts: conflicts.map(({ factType, facts }) => ({ factType, facts })) });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not an auth error */ }
    console.error('[research/conflicts GET]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
