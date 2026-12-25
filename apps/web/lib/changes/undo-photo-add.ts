/**
 * Undo of an `add_photo` batch (kind `photo_add`), which created one photo of
 * one person: the photo is deleted. Its `media` row goes into the undo batch
 * first, without the image itself; the link it came from is in the summary of
 * the undone batch, so it can be added again.
 *
 * It refuses, changing nothing, when someone worked with the photo since: a
 * new caption, chosen as the main photo, moved to another person by a merge,
 * or already deleted.
 */
import { eq, sql } from 'drizzle-orm';
import { getBatchItems, media, mediaPersons, recordItems, startBatch, withFamilyTransaction, type FamilyDatabase } from '@ancstra/db';
import { removePhoto } from '@/lib/photos/service';
import { loadUndoableBatch, type UndoActor, type UndoBlocked, type UndoSuccess } from './undo-batch';
import { readRowsJson } from './restore-rows';

export function undoPhotoAdd(db: FamilyDatabase, batchId: string, actor: UndoActor): Promise<UndoSuccess | UndoBlocked> {
  return withFamilyTransaction(db, async (tx): Promise<UndoSuccess | UndoBlocked> => {
    const batch = await loadUndoableBatch(tx, batchId);
    const items = await getBatchItems(tx, batchId);
    const photoId = items.find((i) => i.tableName === 'media')?.rowId ?? '';
    const personId = items.find((i) => i.tableName === 'media_persons')?.rowId ?? '';

    const blocked = (reason: string): UndoBlocked => ({ undone: false, blockers: [`Photo ${photoId} ${reason}.`] });
    const photo = await tx.select().from(media).where(eq(media.id, photoId)).get();
    if (!photo) return blocked('no longer exists');
    if (photo.updatedAt !== photo.createdAt) return blocked('was edited after this batch');
    const people = await tx.select().from(mediaPersons).where(eq(mediaPersons.mediaId, photoId)).all();
    if (people.length !== 1 || people[0].personId !== personId) return blocked('now belongs to someone else');
    if (people[0].isPortrait) return blocked('was chosen as the main photo after this batch');

    const undo = await startBatch(tx, {
      kind: 'undo', createdBy: actor.userId, tokenId: actor.tokenId, undoesBatchId: batchId, summary: `Undo of "${batch.summary}"`,
    });
    const [before] = await readRowsJson(tx, 'media', sql`id = ${photoId}`);
    await recordItems(tx, undo.id, [{ tableName: 'media', rowId: photoId, action: 'deleted', beforeJson: JSON.stringify(before) }]);
    await removePhoto(tx, photoId);
    await tx.run(sql`UPDATE change_batches SET undone_at = ${undo.createdAt} WHERE id = ${batchId}`);
    return { undone: true, undoBatchId: undo.id, removed: { persons: 0, families: 0, childLinks: 0 }, restored: 0 };
  });
}
