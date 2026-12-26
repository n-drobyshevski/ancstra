import { NextResponse } from 'next/server';
import { listPersonRecords } from '@ancstra/research';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';

/** The saved records about a person, each with the facts it gives about them. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { familyDb } = await withAuth('ai:research', request);
    return NextResponse.json({ records: await listPersonRecords(familyDb, (await params).id) });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not an auth error */ }
    console.error('[persons/[id]/records GET]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
