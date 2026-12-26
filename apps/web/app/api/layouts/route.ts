import { NextResponse } from 'next/server';
import { treeLayouts } from '@ancstra/db';
import { createLayoutSchema } from '@/lib/validation';
import { createLayout } from '@/lib/tree/create-layout';
import { withAuth, handleAuthError } from '@/lib/auth/api-guard';
import { layoutListChanged } from '@/lib/live/changed';

export async function POST(request: Request) {
  try {
    const { ctx, familyDb } = await withAuth('person:edit', request);

    const body = await request.json();
    const parsed = createLayoutSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const { layout, created } = await createLayout(familyDb, parsed.data);
    if (!created) return NextResponse.json(layout);

    layoutListChanged(ctx.familyId, request);

    return NextResponse.json(layout, { status: 201 });
  } catch (error) {
    return handleAuthError(error);
  }
}

export async function GET(request: Request) {
  try {
    const { familyDb } = await withAuth('tree:view', request);

    const layouts = await familyDb
      .select({
        id: treeLayouts.id,
        name: treeLayouts.name,
        isDefault: treeLayouts.isDefault,
        updatedAt: treeLayouts.updatedAt,
      })
      .from(treeLayouts)
      .orderBy(treeLayouts.name)
      .all();

    return NextResponse.json({ layouts });
  } catch (error) {
    return handleAuthError(error);
  }
}
