/**
 * Undo of an `accept_relationship` batch (kind `relationship`).
 *
 * The families, child links and justifications go back to how they were: rows
 * the acceptance changed get their old values, rows it removed are inserted
 * again, child links it created are deleted and families it created are
 * soft-deleted. The proposal is open again, so the user can still decide on it.
 * The state right before the undo goes into the undo batch first.
 *
 * It refuses, changing nothing, when one of those families was edited since,
 * when someone or something was added to it, or when a person whose link would
 * come back has left the tree.
 */
import { sql } from 'drizzle-orm';
import {
  getBatchItems,
  recordItems,
  repairAfterUnlink,
  startBatch,
  withFamilyTransaction,
  type BatchItem,
  type Database,
  type FamilyDatabase,
  type StoredBatch,
  type StoredItem,
} from '@ancstra/db';
import { getRelationshipProposal, recordEvent } from '@ancstra/research';
import { BATCH_REFERENCES, loadUndoableBatch, type UndoActor, type UndoBlocked, type UndoSuccess } from './undo-batch';
import { insertFromBefore, parseBefore, readRowsJson, updateFromBefore } from './restore-rows';

const inSet = (ids: readonly unknown[]) => sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;

const idsOf = (items: readonly StoredItem[], table: string, ...actions: Array<StoredItem['action']>) =>
  items.filter((i) => i.tableName === table && actions.includes(i.action)).map((i) => i.rowId);

async function blockersOf(tx: FamilyDatabase, batch: StoredBatch, items: readonly StoredItem[]): Promise<string[]> {
  const blockers: string[] = [];
  const versions = new Map(items.flatMap((i) => (i.action === 'updated' ? [[i.rowId, Number(parseBefore(i.beforeJson).version)] as const] : [])));

  // Families: as the acceptance left them, and nobody and nothing added since.
  const familyIds = idsOf(items, 'families', 'created', 'updated');
  const families = await readRowsJson(tx, 'families', sql`id IN ${inSet(familyIds)}`);
  const edited = familyIds.filter((id) => {
    const now = families.find((f) => f.id === id);
    return !now || String(now.updated_at) > batch.createdAt || Number(now.version) !== (versions.get(id) ?? 1);
  });
  if (edited.length > 0) blockers.push(`${edited.length} of the families were changed after this batch (e.g. ${edited[0]}).`);
  for (const table of ['children', 'events'] as const) {
    const added = await tx.all<{ id: string }>(sql`
      SELECT id FROM ${sql.raw(table)} WHERE family_id IN ${inSet(idsOf(items, 'families', 'updated'))} AND created_at > ${batch.createdAt}`);
    if (added.length > 0) blockers.push(`${added.length} ${table === 'children' ? 'child link(s)' : 'event(s)'} were added to these families after this batch (e.g. ${added[0]!.id}).`);
  }

  // Child links it created.
  const linkIds = idsOf(items, 'children', 'created');
  const links = await readRowsJson(tx, 'children', sql`id IN ${inSet(linkIds)}`);
  if (links.length < linkIds.length || links.some((l) => Number(l.version) !== 1)) {
    blockers.push('A child link created by this batch was changed or removed afterwards.');
  }

  // Rows outside the batch that refer to rows it created.
  for (const ref of BATCH_REFERENCES) {
    if (ref.parent !== 'families' && ref.parent !== 'children') continue;
    const rows = await tx.all<{ id: string }>(sql`
      SELECT id FROM ${sql.raw(ref.table)}
      WHERE ${sql.raw(ref.column)} IN ${inSet(idsOf(items, ref.parent, 'created'))}
        AND id NOT IN ${inSet(idsOf(items, ref.table, 'created'))}`);
    if (rows.length > 0) blockers.push(`${rows.length} row(s) in ${ref.table} refer to ${ref.parent} this batch created (e.g. ${rows[0]!.id}).`);
  }

  // People whose links come back must still be in the tree.
  const returning = items.flatMap((i) => {
    if (!i.beforeJson) return [];
    const was = parseBefore(i.beforeJson);
    if (i.tableName === 'families') return [was.partner1_id, was.partner2_id];
    return i.tableName === 'children' ? [was.person_id] : [];
  });
  const gone = await tx.all<{ id: string }>(sql`SELECT id FROM persons WHERE id IN ${inSet(returning)} AND deleted_at IS NOT NULL`);
  if (gone.length > 0) blockers.push(`Someone in these families has left the tree since (e.g. ${gone[0]!.id}).`);

  // Links it moved go back into a family that must still be there, without them.
  for (const item of items) {
    if (item.tableName !== 'children' || item.action !== 'deleted') continue;
    const { family_id, person_id } = parseBefore(item.beforeJson);
    const [family] = await readRowsJson(tx, 'families', sql`id = ${family_id}`);
    const again = await readRowsJson(tx, 'children', sql`family_id = ${family_id} AND person_id = ${person_id}`);
    if (!family || again.length > 0 || (family.deleted_at && !familyIds.includes(String(family_id)))) {
      blockers.push(`The family ${family_id} that a child would go back to was changed after this batch.`);
    }
  }

  const sheets = await readRowsJson(tx, 'factsheets', sql`id IN ${inSet(idsOf(items, 'factsheets', 'updated'))}`);
  if (sheets.length === 0 || sheets.some((s) => s.status !== 'merged')) blockers.push('The proposal was changed after it was accepted.');
  return blockers;
}

export async function undoRelationship(db: FamilyDatabase, batchId: string, actor: UndoActor): Promise<UndoSuccess | UndoBlocked> {
  let touched: { childIds: string[]; personIds: string[] } = { childIds: [], personIds: [] };

  const outcome = await withFamilyTransaction(db, async (tx): Promise<UndoSuccess | UndoBlocked> => {
    const batch = await loadUndoableBatch(tx, batchId);
    const items = await getBatchItems(tx, batchId);
    const blockers = await blockersOf(tx, batch, items);
    if (blockers.length > 0) return { undone: false, blockers };

    const of = (table: string, action: StoredItem['action']) => items.filter((i) => i.tableName === table && i.action === action);
    const familyIds = idsOf(items, 'families', 'created');
    const linkIds = idsOf(items, 'children', 'created');

    // 1. The state right before the undo, written first.
    const undo = await startBatch(tx, {
      kind: 'undo', createdBy: actor.userId, tokenId: actor.tokenId, undoesBatchId: batchId, summary: `Undo of "${batch.summary}"`,
    });
    const record: BatchItem[] = [];
    for (const item of items) {
      const [now] = await readRowsJson(tx, item.tableName, sql`id = ${item.rowId}`);
      if (item.action === 'deleted') record.push({ tableName: item.tableName, rowId: item.rowId, action: 'created' });
      else if (now) record.push({ tableName: item.tableName, rowId: item.rowId, action: item.action === 'created' ? 'deleted' : 'updated', beforeJson: JSON.stringify(now) });
    }
    await recordItems(tx, undo.id, record);

    // 2. Whose relatives change: everyone in the families that gain or lose somebody.
    const removedLinks = of('children', 'deleted').map((i) => parseBefore(i.beforeJson));
    const createdLinks = await readRowsJson(tx, 'children', sql`id IN ${inSet(linkIds)}`);
    const around = inSet([...idsOf(items, 'families', 'created', 'updated'), ...[...removedLinks, ...createdLinks].map((l) => l.family_id)]);
    const children = await tx.all<{ id: string }>(sql`SELECT DISTINCT person_id AS id FROM children WHERE family_id IN ${around}`);
    const partners = await tx.all<{ id: string | null }>(sql`
      SELECT partner1_id AS id FROM families WHERE id IN ${around} UNION SELECT partner2_id FROM families WHERE id IN ${around}`);
    const childIds = [...new Set([...children.map((r) => r.id), ...removedLinks.map((l) => String(l.person_id))])];
    touched = { childIds, personIds: [...new Set([...childIds, ...partners.flatMap((r) => r.id ?? [])])] };

    // 3. Take out what it created, then put the rest back.
    await tx.run(sql`DELETE FROM children WHERE id IN ${inSet(linkIds)}`);
    const now = new Date().toISOString();
    await tx.run(sql`UPDATE families SET deleted_at = ${now}, updated_at = ${now} WHERE id IN ${inSet(familyIds)}`);
    const changed = [...of('families', 'updated'), ...of('children', 'updated')];
    for (const item of changed) await updateFromBefore(tx, item.tableName, parseBefore(item.beforeJson), sql`id = ${item.rowId}`, ['id']);
    const removed = [...of('children', 'deleted'), ...of('relationship_justifications', 'deleted')];
    for (const item of removed) await insertFromBefore(tx, item.tableName, parseBefore(item.beforeJson));

    // 4. The proposal waits for an answer again. Only the decision is taken back: notes written since stay.
    for (const item of of('factsheets', 'updated')) {
      const { status, promoted_at } = parseBefore(item.beforeJson);
      await tx.run(sql`UPDATE factsheets SET status = ${status}, promoted_at = ${promoted_at}, updated_at = ${now} WHERE id = ${item.rowId}`);
      const proposal = await getRelationshipProposal(tx as unknown as Database, item.rowId);
      if (proposal) {
        await recordEvent(tx as unknown as Database, {
          threadId: proposal.threadId, eventType: 'note_added', actorId: actor.userId, factsheetId: item.rowId, personId: proposal.person1.id,
          payload: { kind: 'relationship_reopened', relation: proposal.relation, person2Id: proposal.person2.id },
        });
      }
    }
    for (const item of of('research_facts', 'updated')) {
      await tx.run(sql`UPDATE research_facts SET accepted = ${parseBefore(item.beforeJson).accepted}, updated_at = ${now} WHERE id = ${item.rowId}`);
    }

    await tx.run(sql`UPDATE change_batches SET undone_at = ${now} WHERE id = ${batchId}`);
    return {
      undone: true,
      undoBatchId: undo.id,
      removed: { persons: 0, families: familyIds.length, childLinks: linkIds.length },
      restored: changed.length + removed.length,
    };
  });

  // Derived tables, outside the transaction, as undoBatch does.
  if (outcome.undone) await repairAfterUnlink(db, touched);
  return outcome;
}
