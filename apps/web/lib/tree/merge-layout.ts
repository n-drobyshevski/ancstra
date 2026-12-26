/**
 * Merges a change into a saved tree layout without touching the rest of it.
 *
 * Several people can have the same layout open. Saving everyone's positions on
 * every drag would let the last save undo the others' moves, so a save names
 * only what changed and SQLite merges it in one statement (`json_patch`, RFC
 * 7396). There is no read before the write, so two saves can't race.
 */
import { eq, sql } from 'drizzle-orm';
import { retryWhileBusy, treeLayouts, type FamilyDatabase } from '@ancstra/db';
import type { PatchLayoutData } from '../validation';
import type { Point } from './tween-positions';

/** What a change may name. A null position forgets the card's place; only undo needs that. */
export type LayoutMerge = Omit<PatchLayoutData, 'mode' | 'positions'> & { positions?: Record<string, Point | null> };

/** The stored JSON in the current format: old layouts are a flat positions record. */
const current = sql`CASE WHEN json_type(${treeLayouts.layoutData}, '$.positions') = 'object'
  THEN ${treeLayouts.layoutData}
  ELSE json_object('positions', json(${treeLayouts.layoutData})) END`;

/**
 * `mode: 'set'` (default): the change wins. `fan: null` removes the fan, a
 * null colour takes the colour off.
 * `mode: 'fill'`: what is stored wins, so only people the layout doesn't know
 * yet are added.
 *
 * Returns false when the layout doesn't exist.
 */
export async function mergeLayout(db: FamilyDatabase, id: string, change: LayoutMerge & Pick<PatchLayoutData, 'mode'>): Promise<boolean> {
  const { mode, ...data } = change;
  const incoming = JSON.stringify(data);
  const result = await retryWhileBusy(db, () => db
    .update(treeLayouts)
    .set({
      layoutData: mode === 'fill' ? sql`json_patch(${incoming}, ${current})` : sql`json_patch(${current}, ${incoming})`,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(treeLayouts.id, id))
    .run());
  // better-sqlite3 reports `changes`, libsql `rowsAffected`.
  return ((result as unknown as Record<string, number>).changes ?? result.rowsAffected ?? 0) > 0;
}
