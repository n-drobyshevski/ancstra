import { NextResponse } from 'next/server';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { researchChanged } from '@/lib/cache/research-changed';
import { addRecordFact, FactProblemError } from '@/lib/research/record-fact';
import { RecordFactSchema } from '@/lib/validators/research-items';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { ctx, familyDb } = await withAuth('ai:research', request);
    const parsed = RecordFactSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'invalid' }, { status: 400 });
    const fact = await addRecordFact(familyDb, (await params).id, parsed.data, ctx.userId);
    researchChanged({ factsheets: [fact.factsheetId] });
    return NextResponse.json(fact, { status: 201 });
  } catch (err) {
    if (err instanceof FactProblemError) {
      return NextResponse.json({ error: err.problem }, { status: err.problem === 'quote_not_in_text' ? 422 : err.problem === 'factsheet_closed' ? 409 : 404 });
    }
    try { return handleAuthError(err); } catch { /* not an auth error */ }
    console.error('[research/items/[id]/facts POST]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
