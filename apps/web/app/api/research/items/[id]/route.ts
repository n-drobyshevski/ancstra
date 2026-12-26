import { and, eq, isNotNull } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { researchFacts } from '@ancstra/db';
import {
  deleteResearchItem, getResearchItem, ResearchItemInUseError, updateResearchItemContent, updateResearchItemNotes,
} from '@ancstra/research';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { researchChanged } from '@/lib/cache/research-changed';
import { PatchRecordSchema } from '@/lib/validators/research-items';

type Context = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 });

function failed(method: string, err: unknown) {
  try { return handleAuthError(err); } catch { /* not an auth error */ }
  console.error(`[research/items/[id] ${method}]`, err);
  return NextResponse.json({ error: String(err) }, { status: 500 });
}

export async function GET(request: Request, { params }: Context) {
  try {
    const { familyDb } = await withAuth('ai:research', request);
    const item = await getResearchItem(familyDb, (await params).id);
    return item ? NextResponse.json(item) : notFound();
  } catch (err) {
    return failed('GET', err);
  }
}

export async function PATCH(request: Request, { params }: Context) {
  try {
    const { familyDb } = await withAuth('ai:research', request);
    const { id } = await params;
    const parsed = PatchRecordSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'invalid' }, { status: 400 });
    if (!(await getResearchItem(familyDb, id))) return notFound();

    const { title, notes, text } = parsed.data;
    if (text !== undefined) {
      // Facts quote the text word for word, so it stays as it is once they do.
      const quoted = await familyDb.select({ id: researchFacts.id }).from(researchFacts)
        .where(and(eq(researchFacts.researchItemId, id), isNotNull(researchFacts.quote))).limit(1).all();
      if (quoted.length > 0) return NextResponse.json({ error: 'text_quoted' }, { status: 409 });
    }
    if (notes !== undefined) await updateResearchItemNotes(familyDb, id, notes);
    if (title !== undefined || text !== undefined) await updateResearchItemContent(familyDb, id, { title, fullText: text });
    researchChanged();
    return NextResponse.json(await getResearchItem(familyDb, id));
  } catch (err) {
    return failed('PATCH', err);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  try {
    const { familyDb } = await withAuth('ai:research', request);
    const { id } = await params;
    if (!(await getResearchItem(familyDb, id))) return notFound();
    await deleteResearchItem(familyDb, id);
    researchChanged();
    return NextResponse.json({ success: true });
  } catch (err) {
    if (err instanceof ResearchItemInUseError) {
      return NextResponse.json({ error: 'in_use', facts: err.facts, derived: err.derived }, { status: 409 });
    }
    return failed('DELETE', err);
  }
}
