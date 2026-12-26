import { NextResponse } from 'next/server';
import { z } from 'zod/v3';
import { RELATIONSHIP_TYPES } from '@ancstra/db';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { researchChanged } from '@/lib/cache/research-changed';
import {
  getFactsheetLinks,
  createFactsheetLink,
  deleteFactsheetLink,
  suggestFactsheetLinks,
} from '@ancstra/research';

/** For parent_child the parent is the factsheet in the URL and the child is `toFactsheetId`. */
const linkSchema = z.object({
  toFactsheetId: z.string().min(1),
  relationshipType: z.enum(RELATIONSHIP_TYPES),
  sourceFactId: z.string().nullish(),
  confidence: z.enum(['high', 'medium', 'low']).optional(),
  sourceHandle: z.string().nullish(),
  targetHandle: z.string().nullish(),
});

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { familyDb } = await withAuth('ai:research', request);
    const { id } = await params;
    const { searchParams } = new URL(request.url);

    if (searchParams.get('suggest') === 'true') {
      const suggestions = await suggestFactsheetLinks(familyDb, id);
      return NextResponse.json({ suggestions });
    }

    const links = await getFactsheetLinks(familyDb, id);
    return NextResponse.json({ links });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not auth */ }
    console.error('[factsheets/[id]/links GET]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { familyDb } = await withAuth('ai:research', request);
    const { id: fromFactsheetId } = await params;
    const parsed = linkSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success || parsed.data.toFactsheetId === fromFactsheetId) {
      return NextResponse.json({ error: 'toFactsheetId of another factsheet and relationshipType are required' }, { status: 400 });
    }
    const { toFactsheetId, relationshipType, sourceFactId, confidence, sourceHandle, targetHandle } = parsed.data;
    const known = await getFactsheetLinks(familyDb, fromFactsheetId);
    if (known.some((l) => l.fromFactsheetId === toFactsheetId || l.toFactsheetId === toFactsheetId)) {
      return NextResponse.json({ error: 'These factsheets are already linked', code: 'duplicate' }, { status: 409 });
    }

    const result = await createFactsheetLink(familyDb, {
      fromFactsheetId,
      toFactsheetId,
      relationshipType,
      sourceFactId: sourceFactId ?? undefined,
      confidence,
      sourceHandle,
      targetHandle,
    });

    researchChanged({ factsheets: [fromFactsheetId, toFactsheetId] });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not auth */ }
    console.error('[factsheets/[id]/links POST]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}

// DELETE takes the link id in its body, so the dynamic [id] segment is unused
// here — keep the signature unary to satisfy @typescript-eslint/no-unused-vars.
export async function DELETE(request: Request) {
  try {
    const { familyDb } = await withAuth('ai:research', request);
    const body = await request.json();

    if (!body.linkId) {
      return NextResponse.json({ error: 'linkId is required' }, { status: 400 });
    }

    await deleteFactsheetLink(familyDb, body.linkId);

    researchChanged();

    return NextResponse.json({ success: true });
  } catch (err) {
    try { return handleAuthError(err); } catch { /* not auth */ }
    console.error('[factsheets/[id]/links DELETE]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
