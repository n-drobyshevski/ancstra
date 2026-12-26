import { sql } from 'drizzle-orm';
import { getBatchItems, recordItems, startBatch, withFamilyTransaction, type FamilyDatabase } from '@ancstra/db';
import { mergeLayout, type LayoutMerge } from '@/lib/tree/merge-layout';
import { layoutById, valuesOf, type LayoutBatchItem } from '@/lib/tree/save-layout-edits';
import { loadUndoableBatch, type UndoActor, type UndoBlocked, type UndoSuccess } from './undo-batch';

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Undo of a `layout` batch. People drag cards all the time, so a card someone
 * touched since doesn't block the undo: it stays as they left it, and the
 * others go back.
 */
export function undoLayout(db: FamilyDatabase, batchId: string, actor: UndoActor): Promise<UndoSuccess | UndoBlocked> {
  return withFamilyTransaction(db, async (tx): Promise<UndoSuccess | UndoBlocked> => {
    const batch = await loadUndoableBatch(tx, batchId);
    const [stored] = await getBatchItems(tx, batchId, 'tree_layouts');
    const row = stored && await layoutById(tx, stored.rowId);
    if (!row) return { undone: false, blockers: ['The layout this batch changed no longer exists.'] };

    const { before, after } = JSON.parse(stored.beforeJson!) as LayoutBatchItem;
    const now = valuesOf(row.layoutData, after);
    let kept = 0;
    const untouched = <T>(was: Record<string, T>, left: object, is: object): Record<string, T> =>
      Object.fromEntries(Object.entries(was).filter(([id]) => {
        const mine = same((left as Record<string, unknown>)[id], (is as Record<string, unknown>)[id]);
        if (!mine) kept += 1;
        return mine;
      }));
    const restore: LayoutMerge = {
      ...(before.positions ? { positions: untouched(before.positions, after.positions!, now.positions!) } : {}),
      ...(before.colors ? { colors: untouched(before.colors, after.colors!, now.colors!) } : {}),
      ...(before.fan !== undefined && same(after.fan, now.fan) ? { fan: before.fan } : {}),
    };

    const undo = await startBatch(tx, {
      kind: 'undo', createdBy: actor.userId, tokenId: actor.tokenId, undoesBatchId: batchId, summary: `Undo of "${batch.summary}"`,
    });
    const item: LayoutBatchItem = { before: valuesOf(row.layoutData, restore), after: restore };
    await recordItems(tx, undo.id, [{ tableName: 'tree_layouts', rowId: row.id, action: 'updated', beforeJson: JSON.stringify(item) }]);
    await mergeLayout(tx, row.id, restore);
    await tx.run(sql`UPDATE change_batches SET undone_at = ${undo.createdAt} WHERE id = ${batchId}`);
    return {
      undone: true,
      undoBatchId: undo.id,
      removed: { persons: 0, families: 0, childLinks: 0 },
      restored: Object.keys({ ...restore.positions, ...restore.colors }).length,
      layout: { id: row.id, name: row.name, keptAsChangedSince: kept },
    };
  });
}
