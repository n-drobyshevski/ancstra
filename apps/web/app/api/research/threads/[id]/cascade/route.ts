import { NextResponse } from 'next/server';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { researchChanged } from '@/lib/cache/research-changed';
import { cascade } from '@ancstra/research';
import { RELATIONSHIP_TYPES, type RelationshipType } from '@ancstra/db';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { familyDb, ctx } = await withAuth('ai:research', request);
    const { id: threadId } = await params;
    const body = await request.json();

    if (!body.sourceFactsheetId || !body.sourceFactId || !body.newFactsheetTitle || !body.relationshipType) {
      return NextResponse.json(
        { error: 'sourceFactsheetId, sourceFactId, newFactsheetTitle, relationshipType are required' },
        { status: 400 }
      );
    }
    if (!(RELATIONSHIP_TYPES as readonly string[]).includes(body.relationshipType)) {
      return NextResponse.json({ error: 'invalid relationshipType' }, { status: 400 });
    }
    const relationshipType = body.relationshipType as RelationshipType;

    const result = await cascade(familyDb, {
      threadId,
      sourceFactsheetId: body.sourceFactsheetId,
      sourceFactId: body.sourceFactId,
      newFactsheetTitle: body.newFactsheetTitle,
      relationshipType,
      reason: body.reason ?? 'cascade',
      actorId: ctx.userId,
      confidence: body.confidence,
    });

    researchChanged({ thread: threadId });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not auth */ }
    console.error('[thread cascade POST]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
