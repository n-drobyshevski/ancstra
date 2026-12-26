import { sql, type SQL } from 'drizzle-orm';
import type { FamilyDatabase } from './index';
import { getBatchItems, readRows, recordItems, type BatchItem } from './change-batches';

/**
 * "Not ours": somebody looked at an unconfirmed person and decided they belong
 * to another family.
 *
 * Such people are kept with everything known about them, so nobody has to
 * find out twice, but they are not part of the family any more. Two rules make
 * that hold everywhere:
 *
 * - Lists of the family leave them out (`ruled_out_at IS NULL`). They stay
 *   `unconfirmed = 1`, so whatever counts confirmed people skips them already.
 * - No family link joins them to somebody who is still in the family. Links
 *   among people ruled out together stay. The ones that are cut go into the
 *   change batch of the decision (kind `rule_out`), and bringing the person
 *   back restores them.
 */

/** One bound parameter however long the list is. */
const inJson = (ids: readonly string[]) => sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;

/** Leaves out people who are not ours, by a column that holds a person id. */
export const notRuledOut = (personId: SQL): SQL =>
  sql`${personId} NOT IN (SELECT id FROM persons WHERE ruled_out_at IS NOT NULL)`;

/** For a query on person_summary: whether the person is not ours, and why. */
export const RULED_OUT_COLUMNS = sql`
  (SELECT p.ruled_out_at IS NOT NULL FROM persons p WHERE p.id = person_summary.person_id) AS ruledOut,
  (SELECT p.ruled_out_reason FROM persons p WHERE p.id = person_summary.person_id) AS ruledOutReason`;

export interface RuledOutColumns {
  ruledOut: number | null;
  ruledOutReason: string | null;
}

/** Those columns as a field that is only there for people who are not ours. */
export const notOursOf = (row: RuledOutColumns) => (row.ruledOut ? { notOurs: { reason: row.ruledOutReason } } : {});

/**
 * Marks people as not ours. Only unconfirmed ones can be: ruling out somebody
 * who was confirmed starts with taking that back. Returns who changed.
 */
export async function setRuledOut(
  db: FamilyDatabase,
  personIds: readonly string[],
  input: { reason: string | null; now: string },
): Promise<string[]> {
  const rows = await db.all<{ id: string }>(sql`
    SELECT id FROM persons
    WHERE deleted_at IS NULL AND unconfirmed = 1 AND ruled_out_at IS NULL AND id IN ${inJson(personIds)}`);
  const ids = rows.map((r) => r.id);
  if (ids.length === 0) return ids;
  await db.run(sql`
    UPDATE persons SET ruled_out_at = ${input.now}, ruled_out_reason = ${input.reason},
      version = version + 1, updated_at = ${input.now}
    WHERE id IN ${inJson(ids)}`);
  await db.run(sql`UPDATE person_summary SET updated_at_sort = ${input.now} WHERE person_id IN ${inJson(ids)}`);
  return ids;
}

/** Takes the decision back. Returns who changed. */
export async function clearRuledOut(db: FamilyDatabase, personIds: readonly string[], now: string): Promise<string[]> {
  const rows = await db.all<{ id: string }>(sql`
    SELECT id FROM persons WHERE deleted_at IS NULL AND ruled_out_at IS NOT NULL AND id IN ${inJson(personIds)}`);
  const ids = rows.map((r) => r.id);
  if (ids.length === 0) return ids;
  await db.run(sql`
    UPDATE persons SET ruled_out_at = NULL, ruled_out_reason = NULL, version = version + 1, updated_at = ${now}
    WHERE id IN ${inJson(ids)}`);
  await db.run(sql`UPDATE person_summary SET updated_at_sort = ${now} WHERE person_id IN ${inJson(ids)}`);
  return ids;
}

interface FamilyRow {
  id: string;
  partner1_id: string | null;
  partner2_id: string | null;
  deleted_at: string | null;
}
interface ChildRow {
  id: string;
  family_id: string;
  person_id: string;
}

const partnersOf = (f: FamilyRow) => [f.partner1_id, f.partner2_id].filter((id) => id !== null);

/**
 * Cuts the links between these people and those still in the family, and
 * writes the rows as they were into the batch. A family left without a
 * relationship is soft-deleted, unless it has events or citations (the same
 * rule as when a person is deleted). Returns whether anything was cut; the
 * caller then rebuilds paths and summaries.
 */
export async function cutRuledOutLinks(
  db: FamilyDatabase,
  batch: { id: string; createdAt: string },
  personIds: readonly string[],
): Promise<{ cut: boolean; relativeIds: string[] }> {
  const families = await db.all<FamilyRow>(sql`
    SELECT id, partner1_id, partner2_id, deleted_at FROM families
    WHERE deleted_at IS NULL AND (
      partner1_id IN ${inJson(personIds)} OR partner2_id IN ${inJson(personIds)}
      OR id IN (SELECT family_id FROM children WHERE person_id IN ${inJson(personIds)}))`);
  if (families.length === 0) return { cut: false, relativeIds: [] };
  const children = await db.all<ChildRow>(sql`
    SELECT id, family_id, person_id FROM children WHERE family_id IN ${inJson(families.map((f) => f.id))}`);
  const out = new Set((await db.all<{ id: string }>(sql`SELECT id FROM persons WHERE ruled_out_at IS NOT NULL`)).map((r) => r.id));
  const guarded = new Set((await db.all<{ id: string }>(sql`
    SELECT family_id AS id FROM events WHERE family_id IN ${inJson(families.map((f) => f.id))}
    UNION SELECT family_id FROM source_citations WHERE family_id IN ${inJson(families.map((f) => f.id))}`)).map((r) => r.id));

  const familyIds: string[] = [];
  const childIds: string[] = [];
  const dissolved: string[] = [];
  const relatives = new Set<string>();
  for (const f of families) {
    const kids = children.filter((c) => c.family_id === f.id);
    const members = [...partnersOf(f), ...kids.map((c) => c.person_id)];
    const staying = members.filter((id) => !out.has(id));
    if (staying.length === 0 || staying.length === members.length) continue;
    familyIds.push(f.id);
    for (const id of members) relatives.add(id);
    const dissolve = staying.length <= 1 && !guarded.has(f.id);
    if (dissolve) dissolved.push(f.id);
    childIds.push(...kids.filter((c) => dissolve || out.has(c.person_id)).map((c) => c.id));
  }
  if (familyIds.length === 0) return { cut: false, relativeIds: [] };

  const items = (table: string, rows: Array<Record<string, unknown>>, action: BatchItem['action']): BatchItem[] =>
    rows.map((r) => ({ tableName: table, rowId: String(r.id), action, beforeJson: JSON.stringify(r) }));
  await recordItems(db, batch.id, [
    ...items('families', await readRows(db, 'families', familyIds), 'updated'),
    ...items('children', await readRows(db, 'children', childIds), 'deleted'),
    // Go with their child link (ON DELETE CASCADE).
    ...items('relationship_justifications', await readRows(db, 'relationship_justifications', childIds, 'child_link_id'), 'deleted'),
  ]);

  const cutFrom = inJson(familyIds.filter((id) => !dissolved.includes(id)));
  const outIds = inJson([...out]);
  await db.run(sql`UPDATE families SET partner1_id = NULL WHERE id IN ${cutFrom} AND partner1_id IN ${outIds}`);
  await db.run(sql`UPDATE families SET partner2_id = NULL WHERE id IN ${cutFrom} AND partner2_id IN ${outIds}`);
  await db.run(sql`DELETE FROM children WHERE id IN ${inJson(childIds)}`);
  await db.run(sql`UPDATE families SET updated_at = ${batch.createdAt}, version = version + 1 WHERE id IN ${inJson(familyIds)}`);
  await db.run(sql`UPDATE families SET deleted_at = ${batch.createdAt} WHERE id IN ${inJson(dissolved)}`);
  return { cut: true, relativeIds: [...relatives] };
}

type Before<T> = T & Record<string, string | number | null>;

/**
 * Puts back what `cutRuledOutLinks` cut in one batch, as far as the people are
 * back and the place is still free: a partner who has been replaced since
 * stays replaced. `returning` are the people being brought back; links of the
 * others in the batch are left for when they return (`waiting`).
 */
export async function restoreRuledOutLinks(
  db: FamilyDatabase,
  batchId: string,
  returning: ReadonlySet<string>,
  now: string,
): Promise<{ relativeIds: string[]; lost: number; waiting: boolean }> {
  const items = await getBatchItems(db, batchId);
  const before = <T>(table: string) =>
    items.filter((i) => i.tableName === table && i.beforeJson).map((i) => JSON.parse(i.beforeJson!) as Before<T>);
  const families = before<FamilyRow>('families');
  const children = before<ChildRow>('children');
  const people = items.filter((i) => i.tableName === 'persons').map((i) => i.rowId);
  const mentioned = [...people, ...families.flatMap(partnersOf), ...children.map((c) => c.person_id)];
  const state = new Map((await db.all<{ id: string; out: number }>(sql`
    SELECT id, ruled_out_at IS NOT NULL AS out FROM persons WHERE deleted_at IS NULL AND id IN ${inJson(mentioned)}`)).map((p) => [p.id, Boolean(p.out)]));
  const waiting = people.some((id) => state.get(id) === true);
  if (families.length === 0) return { relativeIds: [], lost: 0, waiting };

  // A family this kind of decision dissolved comes back; one deleted by hand doesn't.
  const current = new Map((await db.all<FamilyRow & { ours: number }>(sql`
    SELECT f.id, f.partner1_id, f.partner2_id, f.deleted_at,
           EXISTS (SELECT 1 FROM change_batches b WHERE b.kind = 'rule_out' AND b.created_at = f.deleted_at) AS ours
    FROM families f WHERE f.id IN ${inJson(families.map((f) => f.id))}`)).map((f) => [f.id, f]));
  const linked = new Set((await db.all<{ family_id: string; person_id: string }>(sql`
    SELECT family_id, person_id FROM children WHERE family_id IN ${inJson(families.map((f) => f.id))}`)).map((c) => `${c.family_id}|${c.person_id}`));

  // Somebody who was never ruled out is here because their family was dissolved.
  const ruledOutThen = new Set(people);
  const back = (id: string) => state.get(id) === false && (returning.has(id) || !ruledOutThen.has(id));

  const relatives = new Set<string>();
  let lost = 0;
  for (const f of families) {
    const cur = current.get(f.id);
    const usable = cur && (!cur.deleted_at || cur.ours);
    // Still dissolved while only one of its people is back.
    if (cur?.deleted_at && cur.ours) {
      const members = new Set([
        ...partnersOf(f), ...partnersOf(cur), ...children.filter((c) => c.family_id === f.id).map((c) => c.person_id),
      ].filter((id) => state.get(id) === false));
      if (members.size <= 1) continue;
    }
    for (const slot of ['partner1_id', 'partner2_id'] as const) {
      const id = f[slot];
      if (!id || !back(id) || cur?.[slot] === id) continue;
      if (!usable || cur[slot] !== null) { lost++; continue; }
      await db.run(sql`UPDATE families SET ${sql.raw(slot)} = ${id} WHERE id = ${f.id}`);
    }
    for (const c of children.filter((row) => row.family_id === f.id)) {
      if (!back(c.person_id) || linked.has(`${f.id}|${c.person_id}`)) continue;
      if (!usable) { lost++; continue; }
      await insertRow(db, 'children', c);
      for (const j of before<{ child_link_id: string }>('relationship_justifications')) {
        if (j.child_link_id === c.id) await insertRow(db, 'relationship_justifications', j);
      }
    }
    if (!usable) continue;
    await db.run(sql`UPDATE families SET updated_at = ${now}, version = version + 1 WHERE id = ${f.id}`);
    if (cur.deleted_at) await db.run(sql`UPDATE families SET deleted_at = NULL WHERE id = ${f.id}`);
    const members = await db.all<{ id: string }>(sql`
      SELECT p.id FROM persons p WHERE p.deleted_at IS NULL AND p.ruled_out_at IS NULL AND (
        p.id IN (SELECT person_id FROM children WHERE family_id = ${f.id})
        OR EXISTS (SELECT 1 FROM families x WHERE x.id = ${f.id} AND p.id IN (x.partner1_id, x.partner2_id)))`);
    for (const m of members) relatives.add(m.id);
  }
  return { relativeIds: [...relatives], lost, waiting };
}

async function insertRow(db: FamilyDatabase, table: 'children' | 'relationship_justifications', row: Record<string, string | number | null>) {
  const cols = Object.keys(row).filter((c) => /^[a-z_][a-z0-9_]*$/.test(c));
  await db.run(sql`
    INSERT INTO ${sql.raw(table)} (${sql.raw(cols.join(', '))})
    VALUES (${sql.join(cols.map((c) => sql`${row[c]}`), sql`, `)})`);
}
