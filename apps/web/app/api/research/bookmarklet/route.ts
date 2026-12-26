import { NextResponse } from 'next/server';
import { htmlToText } from '@ancstra/research/read-page';
import { z } from 'zod';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { researchChanged } from '@/lib/cache/research-changed';
import { getActiveThreadIdFromCookies } from '@/lib/research/active-thread-server';
import { saveRecord } from '@/lib/research/save-record';
import { SaveRecordSchema } from '@/lib/validators/research-items';

const MAX_TEXT = 100_000;
const PageSchema = z.object({ html: z.string().max(10_000_000), url: z.string(), title: z.string().optional() });

/** A page sent by the "Save to Ancstra" browser button. Only its words are kept. */
export async function POST(request: Request) {
  try {
    const { ctx, familyDb } = await withAuth('ai:research', request);
    const page = PageSchema.safeParse(await request.json().catch(() => null));
    const record = page.success && SaveRecordSchema.safeParse({
      url: page.data.url,
      title: page.data.title?.trim().slice(0, 500) || undefined,
      text: htmlToText(page.data.html).slice(0, MAX_TEXT) || undefined,
    });
    if (!record || !record.success) return NextResponse.json({ error: 'invalid' }, { status: 400 });

    const threadId = await getActiveThreadIdFromCookies(ctx.familyId);
    const { id } = await saveRecord(familyDb, record.data, { userId: ctx.userId, threadId });
    researchChanged({ thread: threadId });
    return NextResponse.json({ id });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not an auth error */ }
    console.error('[research/bookmarklet POST]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
