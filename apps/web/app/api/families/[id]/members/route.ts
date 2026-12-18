import { NextResponse } from 'next/server';
import { requireAuthContext } from '@/lib/auth/context';
import { requirePermission, ForbiddenError } from '@ancstra/auth';
import { getCentralDb } from '@/lib/db-singleton';
import { listFamilyMembers } from '@/lib/settings/server-data';

/**
 * GET /api/families/[id]/members
 * List all active members of a family with user details.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: familyId } = await params;
    const ctx = await requireAuthContext(request);
    requirePermission(ctx.role, 'members:manage');

    // Verify the request is for the user's current family
    if (ctx.familyId !== familyId) {
      return NextResponse.json(
        { error: 'Forbidden: not a member of this family' },
        { status: 403 }
      );
    }

    const members = await listFamilyMembers(await getCentralDb(), familyId);

    return NextResponse.json(members);
  } catch (error) {
    if (error instanceof ForbiddenError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error instanceof Error && error.message.includes('Not authenticated')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    throw error;
  }
}

/**
 * POST /api/families/[id]/members
 * Not implemented — member creation is handled via invitations.
 */
export async function POST() {
  return NextResponse.json(
    { error: 'Method not allowed. Use invitations to add members.' },
    { status: 405 }
  );
}
