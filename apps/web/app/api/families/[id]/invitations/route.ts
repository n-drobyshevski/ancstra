import { NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import { requireAuthContext } from '@/lib/auth/context';
import { requirePermission, createInvitation, revokeInvite, logActivity, type ActivityAction } from '@ancstra/auth';
import { createCentralDb, centralSchema } from '@ancstra/db';
import { eq, and, isNull, gt } from 'drizzle-orm';

/**
 * The caller's role comes from their active family (requireAuthContext), so
 * the family in the URL must be that same family. Otherwise an admin of one
 * family could manage another family's invitations with their own role.
 */
function wrongFamily(ctx: { familyId: string }, urlFamilyId: string) {
  if (ctx.familyId === urlFamilyId) return null;
  return NextResponse.json({ error: 'Not a member of this family' }, { status: 403 });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireAuthContext(request);
    const { id: familyId } = await params;
    const forbidden = wrongFamily(ctx, familyId);
    if (forbidden) return forbidden;

    requirePermission(ctx.role, 'members:manage');

    const centralDb = createCentralDb();
    const now = new Date().toISOString();

    const pending = await centralDb
      .select()
      .from(centralSchema.invitations)
      .where(
        and(
          eq(centralSchema.invitations.familyId, familyId),
          isNull(centralSchema.invitations.acceptedAt),
          isNull(centralSchema.invitations.revokedAt),
          gt(centralSchema.invitations.expiresAt, now)
        )
      )
      .all();

    return NextResponse.json(pending);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Internal server error';
    if (message === 'Not authenticated or no family membership') {
      return NextResponse.json({ error: message }, { status: 401 });
    }
    if (message.includes('permission')) {
      return NextResponse.json({ error: message }, { status: 403 });
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireAuthContext(request);
    const { id: familyId } = await params;
    const forbidden = wrongFamily(ctx, familyId);
    if (forbidden) return forbidden;

    requirePermission(ctx.role, 'members:manage');

    const body = await request.json();
    const { email, role } = body as { email?: string; role: 'admin' | 'editor' | 'viewer' };

    if (!role || !['admin', 'editor', 'viewer'].includes(role)) {
      return NextResponse.json(
        { error: 'Invalid role. Must be admin, editor, or viewer.' },
        { status: 400 }
      );
    }

    const centralDb = createCentralDb();

    const invitation = await createInvitation(centralDb, {
      familyId,
      invitedById: ctx.userId,
      email,
      role,
      inviterRole: ctx.role,
    });

    const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
    const link = `${baseUrl}/join?token=${invitation.token}`;

    await logActivity(centralDb, {
      familyId,
      userId: ctx.userId,
      action: 'invite_sent' as ActivityAction,
      summary: `Sent an invitation${email ? ` to ${email}` : ''} as ${role}`,
      metadata: { email, role, invitationId: invitation.id },
    });
    revalidateTag('activity', 'max');

    return NextResponse.json({ ...invitation, link }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Internal server error';
    if (message === 'Not authenticated or no family membership') {
      return NextResponse.json({ error: message }, { status: 401 });
    }
    if (message.includes('permission')) {
      return NextResponse.json({ error: message }, { status: 403 });
    }
    if (message.includes('Only owners') || message.includes('limit')) {
      return NextResponse.json({ error: message }, { status: 403 });
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireAuthContext(request);
    const { id: familyId } = await params;
    const forbidden = wrongFamily(ctx, familyId);
    if (forbidden) return forbidden;

    requirePermission(ctx.role, 'members:manage');

    const url = new URL(request.url);
    const invitationId = url.searchParams.get('id');

    if (!invitationId) {
      return NextResponse.json(
        { error: 'Missing invitation id query parameter' },
        { status: 400 }
      );
    }

    const centralDb = createCentralDb();

    // Only revoke invitations that belong to this family.
    const invitation = await centralDb
      .select({ id: centralSchema.invitations.id })
      .from(centralSchema.invitations)
      .where(
        and(
          eq(centralSchema.invitations.id, invitationId),
          eq(centralSchema.invitations.familyId, familyId)
        )
      )
      .get();
    if (!invitation) {
      return NextResponse.json({ error: 'Invitation not found' }, { status: 404 });
    }

    await revokeInvite(centralDb, invitationId, ctx.userId);

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Internal server error';
    if (message === 'Not authenticated or no family membership') {
      return NextResponse.json({ error: message }, { status: 401 });
    }
    if (message.includes('permission')) {
      return NextResponse.json({ error: message }, { status: 403 });
    }
    if (message === 'Invitation not found') {
      return NextResponse.json({ error: message }, { status: 404 });
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
