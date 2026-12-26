import { eq } from 'drizzle-orm';
import { treeLayouts, withFamilyTransaction, type FamilyDatabase } from '@ancstra/db';

export interface NewLayout {
  name: string;
  layoutData: string;
  isDefault?: boolean;
  /** Create it only if there is no default layout yet; otherwise return that one. */
  onlyFirst?: boolean;
}

/** Saves a new layout. A new default replaces the previous one. */
export async function createLayout(db: FamilyDatabase, data: NewLayout) {
  const now = new Date().toISOString();
  return withFamilyTransaction(db, async (tx) => {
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
}
