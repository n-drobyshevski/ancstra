import { revalidateTag } from 'next/cache';
import { NextResponse } from 'next/server';
import type { ResearchItemStatus } from '@ancstra/db';
import { listResearchItems } from '@ancstra/research';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { researchChanged } from '@/lib/cache/research-changed';
import { getActiveThreadIdFromCookies } from '@/lib/research/active-thread-server';
import { PersonGoneError, saveRecord } from '@/lib/research/save-record';
import { SaveRecordSchema } from '@/lib/validators/research-items';

export async function GET(request: Request) {
  try {
    const { familyDb } = await withAuth('ai:research', request);
    const { searchParams } = new URL(request.url);
    const items = await listResearchItems(familyDb, {
      status: (searchParams.get('status') as ResearchItemStatus | null) ?? undefined,
      personId: searchParams.get('personId') ?? undefined,
    });
    return NextResponse.json({ items });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not an auth error */ }
    console.error('[research/items GET]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const { ctx, familyDb } = await withAuth('ai:research', request);
    const parsed = SaveRecordSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'invalid', issues: parsed.error.issues.map((i) => i.message) }, { status: 400 });
    }
    const { personId } = parsed.data;
    const threadId = await getActiveThreadIdFromCookies(ctx.familyId);
    const saved = await saveRecord(familyDb, parsed.data, { userId: ctx.userId, threadId });
    if (personId) revalidateTag(`search-attempts:person:${personId}`, 'max');
    researchChanged({ thread: threadId });
    return NextResponse.json(saved, { status: saved.created ? 201 : 200 });
  } catch (err) {
    if (err instanceof PersonGoneError) return NextResponse.json({ error: 'person_gone' }, { status: 404 });
    try { return handleAuthError(err); } catch { /* not an auth error */ }
    console.error('[research/items POST]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
