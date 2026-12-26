/**
 * The layout tools of the Claude connector: read the shared arrangement and
 * change it. Each change is one batch that `undo_batch` can take back
 * (lib/changes/undo-layout.ts).
 */
import { eq } from 'drizzle-orm';
import {
  recordItems,
  startBatch,
  treeLayouts,
  withFamilyTransaction,
  type FamilyDatabase,
} from '@ancstra/db';
import type { TreeData } from '@ancstra/shared';
import { extractPositions, parseLayoutData, serializeLayoutData } from '@/components/tree/tree-utils';
import { getTreeData } from '../queries';
import type { UndoActor } from '../changes/undo-batch';
import { createLayout } from './create-layout';
import {
  ArrangementError,
  editArrangement,
  makeAutoLayout,
  readArrangement,
  type ArrangementEdits,
  type AutoLayout,
  type EditedArrangement,
} from './edit-arrangement';
import { mergeLayout, type LayoutMerge } from './merge-layout';

type LayoutRow = typeof treeLayouts.$inferSelect;

export interface OpenLayout {
  data: TreeData;
  auto: AutoLayout;
  row: LayoutRow;
  /** The tree had no layout yet, so one was made. */
  created: boolean;
}

export const layoutById = (db: FamilyDatabase, id: string) =>
  db.select().from(treeLayouts).where(eq(treeLayouts.id, id)).get();
const defaultLayout = (db: FamilyDatabase) =>
  db.select().from(treeLayouts).where(eq(treeLayouts.isDefault, true)).get();

/** The layout with this id, or the default one. Null when the tree has none yet. */
export async function openLayout(
  db: FamilyDatabase,
  opts: { layoutId?: string; genealogicalOrdering: boolean },
): Promise<Omit<OpenLayout, 'row' | 'created'> & { row: LayoutRow | null }> {
  const row = opts.layoutId ? await layoutById(db, opts.layoutId) : await defaultLayout(db);
  if (!row && opts.layoutId) throw new ArrangementError(`No layout ${opts.layoutId}. get_tree_layout lists them.`);
  const data = await getTreeData(db);
  return { data, auto: makeAutoLayout(data, opts), row: row ?? null };
}

/** As `openLayout`, but a tree nobody has arranged yet gets the layout its first visitor would save. */
export async function openLayoutForEditing(
  db: FamilyDatabase,
  opts: { layoutId?: string; genealogicalOrdering: boolean },
): Promise<OpenLayout> {
  const open = await openLayout(db, opts);
  if (open.row) return { ...open, row: open.row, created: false };
  if (open.data.persons.length === 0) throw new ArrangementError('The tree has no people yet.');
  const positions = extractPositions(open.auto.laidOut('wide'));
  const { created } = await createLayout(db, {
    name: 'Default', layoutData: serializeLayoutData(positions, null, 'wide'), isDefault: true, onlyFirst: true,
  });
  return { ...open, row: (await defaultLayout(db))!, created };
}

/** What a batch keeps to undo a layout change: the same keys as they were, and as it left them. */
export interface LayoutBatchItem {
  before: LayoutMerge;
  after: LayoutMerge;
}

/** The current values of the keys a change names; null for what isn't there. */
export function valuesOf(layoutData: string, change: LayoutMerge): LayoutMerge {
  const saved = parseLayoutData(layoutData);
  const pick = <T>(from: Record<string, T> | undefined, keys: object) =>
    Object.fromEntries(Object.keys(keys).map((id) => [id, from?.[id] ?? null]));
  return {
    ...(change.positions ? { positions: pick(saved.positions, change.positions) } : {}),
    ...(change.colors ? { colors: pick(saved.colors, change.colors) } : {}),
    ...(change.fan !== undefined ? { fan: saved.fan ?? null } : {}),
  };
}

/** Applies the edits to the layout as it is now, which may have changed since it was opened. */
export async function saveLayoutEdits(
  db: FamilyDatabase,
  { data, auto, row }: OpenLayout,
  edits: ArrangementEdits,
  actor: UndoActor,
): Promise<{ batchId: string | null; edited: EditedArrangement }> {
  // Laying out a large tree takes a moment: not while the database is locked.
  readArrangement(auto, parseLayoutData(row.layoutData));
  return withFamilyTransaction(db, async (tx) => {
    const now = await layoutById(tx, row.id);
    if (!now) throw new ArrangementError(`Layout "${row.name}" was deleted meanwhile.`);
    const edited = editArrangement(data, auto, readArrangement(auto, parseLayoutData(now.layoutData)), edits);
    if (Object.keys(edited.change).length === 0) return { batchId: null, edited };

    const batch = await startBatch(tx, {
      kind: 'layout', createdBy: actor.userId, tokenId: actor.tokenId, summary: `Changed the tree layout "${row.name}"`,
    });
    const item: LayoutBatchItem = { before: valuesOf(now.layoutData, edited.change), after: edited.change };
    await recordItems(tx, batch.id, [{ tableName: 'tree_layouts', rowId: row.id, action: 'updated', beforeJson: JSON.stringify(item) }]);
    await mergeLayout(tx, row.id, edited.change);
    return { batchId: batch.id, edited };
  });
}
