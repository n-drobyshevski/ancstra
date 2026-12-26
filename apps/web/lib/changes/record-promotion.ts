/**
 * Change batch for a promotion through the connector (`promote_factsheet`,
 * modes create and cluster). Runs in the promotion's own transaction.
 *
 * The persons are new, so every row that refers to them (names, events,
 * citations, families and their child links, thread events about them, ...)
 * was made by this promotion: they are found through `BATCH_REFERENCES` and
 * recorded as created. Rows the promotion only updated are recorded with their
 * prior values: the factsheet (status, promoted person) and the research facts
 * that got a citation. `undo_batch` puts those columns back and nothing else.
 */
import { sql } from 'drizzle-orm';
import { createdItems, recordItems, startBatch, type BatchItem, type FamilyDatabase } from '@ancstra/db';
import { BATCH_REFERENCES } from './undo-batch';

const inSet = (ids: readonly string[]) => sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;

/** Tables the promotion updates in place; handled as 'updated' items, never as created. */
const UPDATED_TABLES = new Set(['factsheets', 'research_facts']);

export interface PromotionBefore {
  factsheets: Array<Record<string, unknown>>;
  facts: Array<{ id: string; source_citation_id: string | null; updated_at: string | null }>;
}

/** Read before the promotion runs. */
export async function snapshotBeforePromotion(tx: FamilyDatabase, factsheetIds: readonly string[]): Promise<PromotionBefore> {
  return {
    factsheets: await tx.all<Record<string, unknown>>(sql`
      SELECT id, status, promoted_person_id, promoted_at, cluster_promotion_id, updated_at
      FROM factsheets WHERE id IN ${inSet(factsheetIds)}`),
    facts: await tx.all(sql`
      SELECT id, source_citation_id, updated_at FROM research_facts WHERE factsheet_id IN ${inSet(factsheetIds)}`),
  };
}

export async function recordPromotionBatch(
  tx: FamilyDatabase,
  opts: { userId: string; tokenId: string; personIds: readonly string[]; before: PromotionBefore; summary: string },
): Promise<string> {
  const batch = await startBatch(tx, { kind: 'promotion', createdBy: opts.userId, tokenId: opts.tokenId, summary: opts.summary });

  // Created rows: walk down from the new persons through every reference.
  const found = new Map<string, Set<string>>([['persons', new Set(opts.personIds)]]);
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
      for (const r of rows) set.add(String(r.id));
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
