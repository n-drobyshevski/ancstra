import { NextResponse } from 'next/server';
import { treeLayouts, withFamilyTransaction } from '@ancstra/db';
import { eq } from 'drizzle-orm';
import { createLayoutSchema } from '@/lib/validation';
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

    const data = parsed.data;
    const now = new Date().toISOString();

    const { layout, created } = await withFamilyTransaction(familyDb, async (tx) => {
      const columns = {
        id: treeLayouts.id,
        name: treeLayouts.name,
        isDefault: treeLayouts.isDefault,
        updatedAt: treeLayouts.updatedAt,
      };
      if (data.isDefault) {
        // Two people can open a tree without a layout at the same moment.
        // Both must end up on the same one, or neither sees the other's moves.
        if (data.onlyFirst) {
          const [first] = await tx.select(columns).from(treeLayouts).where(eq(treeLayouts.isDefault, true)).all();
          if (first) return { layout: first, created: false };
        }
        await tx.update(treeLayouts)
          .set({ isDefault: false })
          .where(eq(treeLayouts.isDefault, true))
          .run();
      }
      const [layout] = await tx.insert(treeLayouts)
        .values({
          id: crypto.randomUUID(),
          name: data.name,
          layoutData: data.layoutData,
          isDefault: data.isDefault ?? false,
          createdAt: now,
          updatedAt: now,
        })
        .returning(columns)
        .all();
      return { layout, created: true };
    });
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
