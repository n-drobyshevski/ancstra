import { NextResponse } from 'next/server';
import { requirePermission } from '@ancstra/auth';
import { handleAuthError } from '@/lib/auth/api-guard';
import { requireAuthContext } from '@/lib/auth/context';
import { moveTo } from '@/lib/live/presence';
import { presenceSchema } from '@/lib/validation';

/**
 * A tab says which person its user has open and which field they are editing.
 * Only a tab with an open `/api/live` stream can, and opening that already
 * checked that the family has live editing on, so this stays free of database reads.
 */
export async function POST(request: Request) {
  try {
    const ctx = await requireAuthContext(request);
    requirePermission(ctx.role, 'tree:view');
    const parsed = presenceSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Invalid presence' }, { status: 400 });
    const { client, personId, field } = parsed.data;
    if (!moveTo(ctx.familyId, ctx.userId, client, { personId, field: personId ? field : null })) {
      return NextResponse.json({ error: 'No open stream' }, { status: 409 });
    }
    return new Response(null, { status: 204 });
  } catch (error) {
    return handleAuthError(error);
  }
}
