/**
 * Undo one change batch (ADR-021).
 *
 * What it removes: the persons the batch created (soft delete, through the
 * same code as `deletePersons`) and the families it created (soft delete via
 * `deleted_at`). The family links of those persons go with them
 * (`unlinkDeletedPersons`): batch-created `children` rows are deleted, which is
 * the only hard DELETE. Events, names and citations the batch created stay
 * in place, attached to the removed rows, and so does everything else.
 *
 * What keeps it reversible: before anything is touched, the full prior row of
 * every person, family and child link it will change is written to a new
 * `undo` batch (`change_batch_items.before_json`), pointing at the undone
 * batch. 'updated' items (rows a promotion changed, e.g. a factsheet, or the
 * family of a relative that a new person joined) are restored to their
 * recorded prior state, and the state they had before the restore is kept the
 * same way.
 *
 * When it refuses (and changes nothing): the batch is already undone, is
 * itself an undo, or was not made through the connector; a row it created was
 * edited or removed afterwards; a row outside the batch refers to a row the
 * batch created (a person added as child or partner of an imported person,
 * an event, citation, research fact or factsheet attached to it); or a person
 * deleted earlier still has family links, which `unlinkDeletedPersons` would
 * also remove. There is no force mode.
 *
 * Blockers name ids and counts only, never a person's name.
 */
import { sql } from 'drizzle-orm';
import {
  getBatch,
  getBatchItems,
  readRows,
  recordItems,
  repairAfterUnlink,
  startBatch,
  withFamilyTransaction,
  type BatchItem,
  type FamilyDatabase,
  type StoredBatch,
  type StoredItem,
  type UnlinkedRelatives,
} from '@ancstra/db';
import { softDeletePersonsIn } from '@/lib/persons/bulk-delete';

export class UndoRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UndoRefused';
  }
}

/**
 * Every column that points at a table a batch can create rows in. A row that
 * refers to a batch row and is not itself in the batch blocks the undo. Derived
 * tables (`ancestor_paths`, `person_summary`) are rebuilt and left out; the
 * schema test in `__tests__/changes/undo-batch.test.ts` fails when a new
 * foreign key to one of these parents is missing here.
 */
export const BATCH_REFERENCES = [
  { table: 'person_names', column: 'person_id', parent: 'persons' },
  { table: 'families', column: 'partner1_id', parent: 'persons' },
  { table: 'families', column: 'partner2_id', parent: 'persons' },
  { table: 'children', column: 'person_id', parent: 'persons' },
  { table: 'children', column: 'family_id', parent: 'families' },
  { table: 'events', column: 'person_id', parent: 'persons' },
  { table: 'events', column: 'family_id', parent: 'families' },
  { table: 'source_citations', column: 'person_id', parent: 'persons' },
  { table: 'source_citations', column: 'family_id', parent: 'families' },
  { table: 'source_citations', column: 'event_id', parent: 'events' },
  { table: 'source_citations', column: 'person_name_id', parent: 'person_names' },
  { table: 'biographies', column: 'person_id', parent: 'persons' },
  { table: 'historical_context', column: 'person_id', parent: 'persons' },
  { table: 'research_item_persons', column: 'person_id', parent: 'persons' },
  { table: 'tree_group_members', column: 'person_id', parent: 'persons' },
  { table: 'media_persons', column: 'person_id', parent: 'persons' },
  { table: 'research_facts', column: 'person_id', parent: 'persons' },
  { table: 'research_facts', column: 'source_citation_id', parent: 'source_citations' },
  { table: 'research_canvas_positions', column: 'person_id', parent: 'persons' },
  { table: 'match_candidates', column: 'person_id', parent: 'persons' },
  { table: 'relationship_justifications', column: 'family_id', parent: 'families' },
  { table: 'relationship_justifications', column: 'child_link_id', parent: 'children' },
  { table: 'relationship_justifications', column: 'source_citation_id', parent: 'source_citations' },
  { table: 'factsheets', column: 'promoted_person_id', parent: 'persons' },
  { table: 'research_threads', column: 'seed_person_id', parent: 'persons' },
  { table: 'research_thread_events', column: 'person_id', parent: 'persons' },
  { table: 'search_attempts', column: 'person_id', parent: 'persons' },
  // `sources` rows an update_person citation creates.
  { table: 'source_citations', column: 'source_id', parent: 'sources' },
  { table: 'research_items', column: 'promoted_source_id', parent: 'sources' },
  { table: 'research_thread_events', column: 'source_id', parent: 'sources' },
] as const;

/** Tables whose foreign keys to the batch parents are derived data, rebuilt after an undo. */
export const DERIVED_REFERENCE_TABLES = ['ancestor_paths', 'person_summary'] as const;

/**
 * 'updated' items of these tables are restored from `before_json`. Family
 * links come back before the persons go: deleting a person dissolves the
 * families it leaves empty, with the child links still in them.
 */
const RESTORED_FIRST = ['families', 'children'] as const;
const RESTORED_LAST = ['factsheets', 'research_facts'] as const;
const RESTORABLE_TABLES = [...RESTORED_FIRST, ...RESTORED_LAST] as const;

const SAMPLE = 3;
const MAX_BLOCKERS = 20;
/** Ids per statement: one bound parameter each, SQLite allows 32766. */
const ID_CHUNK = 20000;

const inSet = (ids: readonly string[]) => sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;

function sample(ids: readonly string[]): string {
  const shown = ids.slice(0, SAMPLE).join(', ');
  return ids.length > SAMPLE ? `${shown}, …` : shown;
}

export interface UndoSuccess {
  undone: true;
  undoBatchId: string;
  removed: { persons: number; families: number; childLinks: number };
  restored: number;
  /** Set when the batch changed a layout. Cards someone changed since were left alone. */
  layout?: { id: string; name: string; keptAsChangedSince: number };
}
export interface UndoBlocked {
  undone: false;
  blockers: string[];
}

export interface UndoActor {
  userId: string;
  tokenId: string | null;
}

/** The batch row, or the reason it cannot be undone at all. Throws `UndoRefused`. */
export async function loadUndoableBatch(db: FamilyDatabase, batchId: string): Promise<StoredBatch> {
  const batch = await getBatch(db, batchId);
  if (!batch) throw new UndoRefused(`No change batch ${batchId} in this family.`);
  if (batch.undoneAt) throw new UndoRefused(`Batch ${batchId} was already undone on ${batch.undoneAt}.`);
  if (batch.kind === 'undo') throw new UndoRefused('A batch that records an undo cannot itself be undone.');
  if (!batch.tokenId) {
    throw new UndoRefused('This batch was not made through the Claude connector, so it can only be reverted in Ancstra.');
  }
  return batch;
}

function idsOf(items: readonly StoredItem[], table: string, action?: StoredItem['action']): string[] {
  return items.filter((i) => i.tableName === table && (!action || i.action === action)).map((i) => i.rowId);
}

async function rowIdExpr(tx: FamilyDatabase, table: string): Promise<string> {
  const cols = await tx.all<{ name: string }>(sql`SELECT name FROM pragma_table_info(${table})`);
  return cols.some((c) => c.name === 'id') ? 'id' : 'rowid';
}

async function findBlockers(tx: FamilyDatabase, batch: StoredBatch, items: readonly StoredItem[]): Promise<string[]> {
  const blockers: string[] = [];
  const personIds = idsOf(items, 'persons', 'created');
  const familyIds = idsOf(items, 'families', 'created');

  // 1. Rows the batch created that were changed or removed since.
  const modified = async (table: string, ids: string[], extra: ReturnType<typeof sql>, label: string) => {
    if (ids.length === 0) return;
    const rows = await tx.all<{ id: string }>(sql`SELECT id FROM ${sql.raw(table)} WHERE id IN ${inSet(ids)} AND (${extra})`);
    const present = await tx.all<{ n: number }>(sql`SELECT COUNT(*) AS n FROM ${sql.raw(table)} WHERE id IN ${inSet(ids)}`);
    const missing = ids.length - Number(present[0]?.n ?? 0);
    if (rows.length > 0) {
      blockers.push(`${rows.length} ${label} created by this batch were changed or removed afterwards (e.g. ${sample(rows.map((r) => r.id))}).`);
    }
    if (missing > 0) blockers.push(`${missing} ${label} created by this batch no longer exist.`);
  };
  const createdAt = batch.createdAt;
  await modified('persons', personIds, sql`version <> 1 OR updated_at > ${createdAt} OR deleted_at IS NOT NULL`, 'people');
  await modified('families', familyIds, sql`version <> 1 OR updated_at > ${createdAt} OR deleted_at IS NOT NULL`, 'families');
  await modified('events', idsOf(items, 'events', 'created'), sql`version <> 1 OR updated_at > ${createdAt}`, 'events');
  await modified('person_names', idsOf(items, 'person_names', 'created'), sql`version <> 1`, 'names');
  await modified('children', idsOf(items, 'children', 'created'), sql`version <> 1`, 'child links');

  // 2. Rows outside the batch that refer to rows it created.
  const byTable = new Map<string, string[]>();
  for (const i of items) byTable.set(i.tableName, [...(byTable.get(i.tableName) ?? []), i.rowId]);
  for (const ref of BATCH_REFERENCES) {
    const parents = idsOf(items, ref.parent, 'created');
    if (parents.length === 0) continue;
    const own = byTable.get(ref.table) ?? [];
    const idExpr = sql.raw(await rowIdExpr(tx, ref.table));
    const rows = await tx.all<{ id: string }>(sql`
      SELECT ${idExpr} AS id FROM ${sql.raw(ref.table)}
      WHERE ${sql.raw(ref.column)} IN ${inSet(parents)}
        AND ${idExpr} NOT IN ${inSet(own)}
    `);
    if (rows.length > 0) {
      blockers.push(
        `${rows.length} row(s) in ${ref.table} outside this batch refer to ${ref.parent} it created, via ${ref.column} (e.g. ${sample(rows.map((r) => String(r.id)))}).`,
      );
    }
  }

  // 3. People deleted earlier that still hold family links: unlinkDeletedPersons would remove those links too.
  const stale = await tx.all<{ id: string }>(sql`
    SELECT d.id FROM persons d
    WHERE d.deleted_at IS NOT NULL AND d.id NOT IN ${inSet(personIds)}
      AND (
        EXISTS (SELECT 1 FROM families f WHERE f.deleted_at IS NULL AND (f.partner1_id = d.id OR f.partner2_id = d.id))
        OR EXISTS (SELECT 1 FROM children c WHERE c.person_id = d.id)
      )
    LIMIT 5
  `);
  if (stale.length > 0) {
    blockers.push(`Some people deleted earlier still have family links (e.g. ${sample(stale.map((r) => r.id))}); undoing would also remove those links. Repair the tree first.`);
  }

  // 4. Rows a promotion changed must still be in the state it left them.
  const sheetIds = idsOf(items, 'factsheets', 'updated');
  if (sheetIds.length > 0) {
    const changed = await tx.all<{ id: string }>(sql`
      SELECT id FROM factsheets
      WHERE id IN ${inSet(sheetIds)} AND (status NOT IN ('promoted', 'merged') OR promoted_person_id IS NULL OR promoted_person_id NOT IN ${inSet(personIds)})
    `);
    if (changed.length > 0) blockers.push(`${changed.length} factsheet(s) were changed after the promotion (e.g. ${sample(changed.map((r) => r.id))}).`);
  }

  const familiesNow = await tx.all<{ id: string; version: number; updated_at: string }>(sql`
    SELECT id, version, updated_at FROM families WHERE id IN ${inSet(idsOf(items, 'families', 'updated'))}`);
  const linksNow = await tx.all<{ id: string; version: number; family_id: string }>(sql`
    SELECT id, version, family_id FROM children WHERE id IN ${inSet(idsOf(items, 'children', 'updated'))}`);
  const batchFamilies = new Set(byTable.get('families'));
  const asLeft = new Map<string, number>([
    ...familiesNow.filter((f) => f.updated_at <= createdAt).map((f) => [f.id, f.version] as const),
    ...linksNow.filter((c) => batchFamilies.has(c.family_id)).map((c) => [c.id, c.version] as const),
  ]);
  const edited = items.filter((i) =>
    i.action === 'updated' && (RESTORED_FIRST as readonly string[]).includes(i.tableName)
    && asLeft.get(i.rowId) !== (JSON.parse(i.beforeJson!) as { version: number }).version);
  if (edited.length > 0) {
    blockers.push(`${edited.length} family link(s) of people who were in the tree before were changed after the promotion (e.g. ${sample(edited.map((i) => i.rowId))}).`);
  }

  return blockers.length > MAX_BLOCKERS
    ? [...blockers.slice(0, MAX_BLOCKERS), `…and ${blockers.length - MAX_BLOCKERS} more.`]
    : blockers;
}

const asItems = (table: string, rows: Array<Record<string, unknown>>, action: BatchItem['action'], key = 'id'): BatchItem[] =>
  rows.map((r) => ({ tableName: table, rowId: String(r[key]), action, beforeJson: JSON.stringify(r) }));

export async function undoBatch(db: FamilyDatabase, batchId: string, actor: UndoActor): Promise<UndoSuccess | UndoBlocked> {
  // Batches that restore rows from `before_json` have their own undo.
  const kind = (await loadUndoableBatch(db, batchId)).kind;
  if (kind === 'person_update') return (await import('./undo-person-update')).undoPersonUpdate(db, batchId, actor);
  if (kind === 'photo_add') return (await import('./undo-photo-add')).undoPhotoAdd(db, batchId, actor);
  if (kind === 'merge') return (await import('./undo-merge')).undoMerge(db, batchId, actor);
  if (kind === 'relationship') return (await import('./undo-relationship')).undoRelationship(db, batchId, actor);
  if (kind === 'layout') return (await import('./undo-layout')).undoLayout(db, batchId, actor);
  let unlinked: UnlinkedRelatives | null = null;
  let removedPersonIds: string[] = [];
  let relinked: Pick<UnlinkedRelatives, 'childIds' | 'personIds'> = { childIds: [], personIds: [] };

  const outcome = await withFamilyTransaction(db, async (tx): Promise<UndoSuccess | UndoBlocked> => {
    const batch = await loadUndoableBatch(tx, batchId);
    const items = await getBatchItems(tx, batchId);
    const blockers = await findBlockers(tx, batch, items);
    if (blockers.length > 0) return { undone: false, blockers };

    const personIds = idsOf(items, 'persons', 'created');
    removedPersonIds = personIds;
    const familyIds = idsOf(items, 'families', 'created');
    const childIds = idsOf(items, 'children', 'created');
    const updated = items.filter((i) => i.action === 'updated' && (RESTORABLE_TABLES as readonly string[]).includes(i.tableName));

    const undo = await startBatch(tx, {
      kind: 'undo',
      createdBy: actor.userId,
      tokenId: actor.tokenId,
      undoesBatchId: batchId,
      summary: `Undo of "${batch.summary}"`,
    });

    // Write the prior state of everything that is about to change, first.
    const record: BatchItem[] = [
      ...asItems('persons', await readRows(tx, 'persons', personIds), 'deleted'),
      ...asItems('families', await readRows(tx, 'families', familyIds), 'deleted'),
      ...asItems('children', await readRows(tx, 'children', childIds), 'deleted'),
    ];
    for (const table of RESTORABLE_TABLES) {
      const mine = updated.filter((i) => i.tableName === table).map((i) => i.rowId);
      record.push(...asItems(table, await readRows(tx, table, mine), 'updated'));
    }
    await recordItems(tx, undo.id, record);

    const restore = async (tables: readonly string[]) => {
      for (const item of updated) {
        if (!item.beforeJson || !tables.includes(item.tableName)) continue;
        const before = JSON.parse(item.beforeJson) as Record<string, unknown>;
        const cols = Object.keys(before).filter((c) => c !== 'id' && /^[a-z_][a-z0-9_]*$/.test(c));
        if (cols.length === 0) continue;
        const assignments = sql.join(cols.map((c) => sql`${sql.raw(c)} = ${before[c] as string | number | null}`), sql`, `);
        await tx.run(sql`UPDATE ${sql.raw(item.tableName)} SET ${assignments} WHERE id = ${item.rowId}`);
      }
    };

    // Whoever the batch linked, before the links go.
    const linkIds = [...childIds, ...idsOf(items, 'children', 'updated')];
    const linkedFamilies = [...familyIds, ...idsOf(items, 'families', 'updated')];
    relinked = {
      childIds: (await tx.all<{ id: string }>(sql`SELECT DISTINCT person_id AS id FROM children WHERE id IN ${inSet(linkIds)}`)).map((r) => r.id),
      personIds: (await tx.all<{ id: string }>(sql`
        SELECT partner1_id AS id FROM families WHERE id IN ${inSet(linkedFamilies)} AND partner1_id IS NOT NULL
        UNION SELECT partner2_id FROM families WHERE id IN ${inSet(linkedFamilies)} AND partner2_id IS NOT NULL
        UNION SELECT person_id FROM children WHERE family_id IN ${inSet(linkedFamilies)}`)).map((r) => r.id),
    };
    await restore(RESTORED_FIRST);
    await tx.run(sql`DELETE FROM children WHERE id IN ${inSet(childIds)}`);

    // Remove: persons through the shared soft delete (it unlinks their families), then the batch's families.
    let affected = 0;
    for (let i = 0; i < personIds.length; i += ID_CHUNK) {
      const step = await softDeletePersonsIn(tx, personIds.slice(i, i + ID_CHUNK));
      affected += step.affected;
      unlinked = mergeUnlinked(unlinked, step.unlinked);
    }
    const now = new Date().toISOString();
    for (let i = 0; i < familyIds.length; i += ID_CHUNK) {
      await tx.run(sql`UPDATE families SET deleted_at = ${now}, updated_at = ${now} WHERE id IN ${inSet(familyIds.slice(i, i + ID_CHUNK))} AND deleted_at IS NULL`);
    }

    await restore(RESTORED_LAST);

    await tx.run(sql`UPDATE change_batches SET undone_at = ${now} WHERE id = ${batchId}`);
    return {
      undone: true,
      undoBatchId: undo.id,
      removed: { persons: affected, families: familyIds.length, childLinks: childIds.length },
      restored: updated.length,
    };
  });

  if (outcome.undone) {
    // Derived tables, outside the transaction (the same order deletePersons uses).
    const gone = new Set(removedPersonIds);
    const rest = unlinked ?? { childIds: [], personIds: [] };
    await repairAfterUnlink(db, {
      childIds: [...new Set([...rest.childIds, ...relinked.childIds])].filter((id) => !gone.has(id)),
      personIds: [...new Set([...rest.personIds, ...relinked.personIds])].filter((id) => !gone.has(id)),
    });
  }
  return outcome;
}

function mergeUnlinked(a: UnlinkedRelatives | null, b: UnlinkedRelatives): UnlinkedRelatives {
  if (!a) return b;
  return {
    childIds: [...new Set([...a.childIds, ...b.childIds])],
    personIds: [...new Set([...a.personIds, ...b.personIds])],
    dissolvedFamilyIds: [...new Set([...a.dissolvedFamilyIds, ...b.dissolvedFamilyIds])],
  };
}
