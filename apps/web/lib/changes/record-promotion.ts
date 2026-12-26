/**
 * Change batch for a promotion through the connector (`promote_factsheet`,
 * modes create and cluster). Runs in the promotion's own transaction.
 *
 * The persons are new, so every row that refers to them (names, events,
 * citations, families and their child links, thread events about them, ...)
 * was made by this promotion: they are found through `BATCH_REFERENCES` and
 * recorded as created. Rows the promotion only updated are recorded with their
 * prior values: the factsheet (status, promoted person) and the research facts
 * that got a citation, and, when relatives of the new people were in the tree
 * already, the families and child links those relatives had. `undo_batch` puts
 * those columns back and nothing else.
 */
import { sql } from 'drizzle-orm';
import { createdItems, recordItems, startBatch, type BatchItem, type FamilyDatabase } from '@ancstra/db';
import { BATCH_REFERENCES } from './undo-batch';

const inSet = (ids: readonly string[]) => sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;

/** Tables the promotion updates in place; handled as 'updated' items, never as created. */
const UPDATED_TABLES = new Set(['factsheets', 'research_facts']);

type Row = Record<string, unknown> & { id: string };

export interface PromotionBefore {
  /** People in the tree whom the new ones may be linked to. */
  relatives: string[];
  /** Their families, and every child link of those. */
  families: Row[];
  children: Row[];
  factsheets: Array<Record<string, unknown>>;
  facts: Array<{ id: string; source_citation_id: string | null; updated_at: string | null }>;
}

async function familiesOf(tx: FamilyDatabase, personIds: readonly string[]): Promise<Pick<PromotionBefore, 'families' | 'children'>> {
  if (personIds.length === 0) return { families: [], children: [] };
  const people = inSet(personIds);
  const families = await tx.all<Row>(sql`
    SELECT id, partner1_id, partner2_id, version, updated_at, deleted_at FROM families
    WHERE deleted_at IS NULL AND (
      partner1_id IN ${people} OR partner2_id IN ${people} OR id IN (SELECT family_id FROM children WHERE person_id IN ${people}))`);
  const children = await tx.all<Row>(sql`
    SELECT id, family_id, version FROM children WHERE family_id IN ${inSet(families.map((f) => f.id))}`);
  return { families, children };
}

/** Read before the promotion runs. `factsheetIds`: the ones to promote and those of relatives in the tree. */
export async function snapshotBeforePromotion(tx: FamilyDatabase, factsheetIds: readonly string[]): Promise<PromotionBefore> {
  const sheets = await tx.all<Row & { status: string; promoted_person_id: string | null }>(sql`
    SELECT id, status, promoted_person_id, promoted_at, cluster_promotion_id, updated_at
    FROM factsheets WHERE id IN ${inSet(factsheetIds)}`);
  const relatives = sheets.flatMap((f) => f.promoted_person_id ?? []);
  const promoting = sheets.filter((f) => f.status === 'draft' || f.status === 'ready');
  return {
    relatives,
    ...(await familiesOf(tx, relatives)),
    factsheets: promoting,
    facts: await tx.all(sql`
      SELECT id, source_citation_id, updated_at FROM research_facts WHERE factsheet_id IN ${inSet(promoting.map((f) => f.id))}`),
  };
}

export async function recordPromotionBatch(
  tx: FamilyDatabase,
  opts: { userId: string; tokenId: string; personIds: readonly string[]; before: PromotionBefore; summary: string },
): Promise<string> {
  const batch = await startBatch(tx, { kind: 'promotion', createdBy: opts.userId, tokenId: opts.tokenId, summary: opts.summary });

  // Families and child links the relatives had before are not created rows.
  const earlier = new Map([
    ['families', new Map(opts.before.families.map((f) => [f.id, f]))],
    ['children', new Map(opts.before.children.map((c) => [c.id, c]))],
  ]);
  const added = await familiesOf(tx, opts.before.relatives);

  // Created rows: walk down from the new persons, and the relatives' new families, through every reference.
  const found = new Map<string, Set<string>>([
    ['persons', new Set(opts.personIds)],
    ['families', new Set(added.families.flatMap((f) => (earlier.get('families')!.has(f.id) ? [] : [f.id])))],
    ['children', new Set(added.children.flatMap((c) => (earlier.get('children')!.has(c.id) ? [] : [c.id])))],
  ]);
  const pk = async (table: string) => ((await tx.all<{ name: string }>(sql`SELECT name FROM pragma_table_info(${table})`)).some((c) => c.name === 'id') ? 'id' : 'rowid');
  // Parents first: persons → (names, families, events, children, ...) → (children, events of families) → citations → ...
  for (let pass = 0; pass < 4; pass++) {
    for (const ref of BATCH_REFERENCES) {
      if (UPDATED_TABLES.has(ref.table)) continue;
      const parents = found.get(ref.parent);
      if (!parents || parents.size === 0) continue;
      const idCol = await pk(ref.table);
      const rows = await tx.all<{ id: string }>(sql`
        SELECT ${sql.raw(idCol)} AS id FROM ${sql.raw(ref.table)} WHERE ${sql.raw(ref.column)} IN ${inSet([...parents])}`);
      const set = found.get(ref.table) ?? new Set<string>();
      for (const r of rows) if (!earlier.get(ref.table)?.has(String(r.id))) set.add(String(r.id));
      found.set(ref.table, set);
    }
  }
  // Siblings whose parents are unknown get a family that no new person is a
  // partner in, so the walk above does not reach it.
  const people = inSet(opts.personIds);
  const siblings = await tx.all<{ id: string }>(sql`
    SELECT id FROM families
    WHERE partner1_id IS NULL AND partner2_id IS NULL
      AND id IN (SELECT family_id FROM children WHERE person_id IN ${people})
      AND NOT EXISTS (SELECT 1 FROM children WHERE family_id = families.id AND person_id NOT IN ${people})`);
  found.set('families', new Set([...(found.get('families') ?? []), ...siblings.map((f) => f.id)]));

  const items: BatchItem[] = [];
  for (const [table, ids] of found) items.push(...createdItems(table, [...ids]));

  // Updated rows, with their prior values.
  for (const [table, rows] of earlier) {
    const columns = table === 'families' ? sql`id, partner1_id, partner2_id, deleted_at` : sql`id, family_id`;
    const now = await tx.all<Row>(sql`SELECT ${columns} FROM ${sql.raw(table)} WHERE id IN ${inSet([...rows.keys()])}`);
    for (const row of now) {
      const was = rows.get(row.id)!;
      if (Object.keys(row).some((column) => row[column] !== was[column])) {
        items.push({ tableName: table, rowId: row.id, action: 'updated', beforeJson: JSON.stringify(was) });
      }
    }
  }
  for (const sheet of opts.before.factsheets) {
    items.push({ tableName: 'factsheets', rowId: String(sheet.id), action: 'updated', beforeJson: JSON.stringify(sheet) });
  }
  if (opts.before.facts.length > 0) {
    const now = await tx.all<{ id: string; source_citation_id: string | null }>(sql`
      SELECT id, source_citation_id FROM research_facts WHERE id IN ${inSet(opts.before.facts.map((f) => f.id))}`);
    const current = new Map(now.map((f) => [f.id, f.source_citation_id]));
    for (const f of opts.before.facts) {
      if (current.get(f.id) !== f.source_citation_id) {
        items.push({ tableName: 'research_facts', rowId: f.id, action: 'updated', beforeJson: JSON.stringify(f) });
      }
    }
  }

  await recordItems(tx, batch.id, items);
  return batch.id;
}
