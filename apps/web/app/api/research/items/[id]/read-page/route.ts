import { NextResponse } from 'next/server';
import { getResearchItem, updateResearchItemContent } from '@ancstra/research';
import { PageError, readPage } from '@ancstra/research/read-page';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { researchChanged } from '@/lib/cache/research-changed';
import { hostOf } from '@/lib/research/link-display';

/** Open the page a record points to and save its words. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { familyDb } = await withAuth('ai:research', request);
    const { id } = await params;
    const item = await getResearchItem(familyDb, id);
    if (!item?.url) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    // Facts may quote the saved words, so they are never replaced.
    if (item.fullText?.trim()) return NextResponse.json({ error: 'has_text' }, { status: 409 });

    const page = await readPage(item.url);
    await updateResearchItemContent(familyDb, id, {
      fullText: page.text,
      // Keep a title somebody wrote; replace the site's name that stood in for one.
      ...(page.title && item.title === hostOf(item.url) && { title: page.title }),
      ...(page.description && !item.snippet && { snippet: page.description }),
    });
    researchChanged();
    return NextResponse.json({ id });
  } catch (err) {
    if (err instanceof PageError) return NextResponse.json({ error: err.problem }, { status: 422 });
    try { return handleAuthError(err); } catch { /* not an auth error */ }
    console.error('[research/items/[id]/read-page POST]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
