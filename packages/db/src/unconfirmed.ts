import { sql } from 'drizzle-orm';
import { relatedSets, unlinkedUnconfirmed } from '@ancstra/shared';
import type { FamilyDatabase } from './index';

/** One bound parameter however long the list is. */
const inJson = (ids: readonly string[]) => sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;

/**
 * Group names people used for "we don't know yet that they are ours" before
 * the mark existed. Compared in JS: SQLite's lower() only folds ASCII.
 */
export function isUnconfirmedGroupName(name: string): boolean {
  const plain = name.toLowerCase().replaceAll('ё', 'е').replace(/[^\p{L}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  return /^(не ?подтвержден[а-я]*|un ?confirmed|not confirmed)( (люди|persons|people))?$/u.test(plain);
}

/** Hand-picked groups with such a name, in the order the app lists them. */
export async function unconfirmedGroupIds(db: FamilyDatabase): Promise<string[]> {
  const groups = await db.all<{ id: string; name: string }>(
    sql`SELECT id, name FROM tree_groups WHERE kind = 'manual' ORDER BY sort_order, created_at, id`);
  return groups.filter((g) => isUnconfirmedGroupName(g.name)).map((g) => g.id);
}

/** Marks the members of such groups. Returns how many people got the mark. */
export async function markUnconfirmedFromGroups(db: FamilyDatabase): Promise<number> {
  const ids = await unconfirmedGroupIds(db);
  if (ids.length === 0) return 0;
  const people = sql`
    unconfirmed = 0 AND deleted_at IS NULL
    AND id IN (SELECT person_id FROM tree_group_members WHERE mode = 'include' AND group_id IN ${inJson(ids)})`;
  const [row] = await db.all<{ n: number }>(sql`SELECT COUNT(*) AS n FROM persons WHERE ${people}`);
  await db.run(sql`UPDATE persons SET unconfirmed = 1 WHERE ${people}`);
  return Number(row?.n ?? 0);
}

/**
 * Such a group says the same as the mark, so it follows the mark: marked
 * people join it and confirmed people leave it. (The other way round, joining
 * it marks someone; see the app's lib/tree-groups/service.ts.) Does nothing in
 * a tree without one.
 */
export async function syncUnconfirmedGroups(db: FamilyDatabase, personIds: readonly string[], unconfirmed: boolean): Promise<void> {
  if (personIds.length === 0) return;
  const groups = await unconfirmedGroupIds(db);
  if (groups.length === 0) return;
  if (!unconfirmed) {
    await db.run(sql`DELETE FROM tree_group_members WHERE group_id IN ${inJson(groups)} AND person_id IN ${inJson(personIds)}`);
    return;
  }
  await db.run(sql`
    INSERT OR REPLACE INTO tree_group_members (group_id, person_id, mode)
    SELECT ${groups[0]!}, id, 'include' FROM persons
    WHERE id IN ${inJson(personIds)}
      AND id NOT IN (SELECT person_id FROM tree_group_members WHERE mode = 'include' AND group_id IN ${inJson(groups)})`);
}

/**
 * Sets or clears the mark. Returns the ids that really changed; people who
 * are deleted, unknown, not ours or already as asked are left alone. Several writes: run
 * it in a transaction.
 */
export async function setUnconfirmed(
  db: FamilyDatabase,
  personIds: readonly string[],
  unconfirmed: boolean,
  now = new Date().toISOString(),
): Promise<string[]> {
  const value = unconfirmed ? 1 : 0;
  const rows = await db.all<{ id: string }>(sql`
    SELECT id FROM persons
    WHERE deleted_at IS NULL AND ruled_out_at IS NULL AND unconfirmed <> ${value} AND id IN ${inJson(personIds)}`);
  const changed = rows.map((r) => r.id);
  if (changed.length === 0) return changed;
  await db.run(sql`
    UPDATE persons SET unconfirmed = ${value}, version = version + 1, updated_at = ${now} WHERE id IN ${inJson(changed)}`);
  await db.run(sql`UPDATE person_summary SET updated_at_sort = ${now} WHERE person_id IN ${inJson(changed)}`);
  await syncUnconfirmedGroups(db, changed, unconfirmed);
  return changed;
}

/** The family as it is shown: without people who are not ours. */
async function loadPeople(db: FamilyDatabase): Promise<{ id: string; unconfirmed: boolean }[]> {
  const rows = await db.all<{ id: string; unconfirmed: number }>(sql`SELECT id, unconfirmed FROM persons WHERE deleted_at IS NULL AND ruled_out_at IS NULL`);
  return rows.map((p) => ({ id: p.id, unconfirmed: Boolean(p.unconfirmed) }));
}

async function loadLinks(db: FamilyDatabase) {
  const families = await db.all<{ id: string; partner1Id: string | null; partner2Id: string | null }>(sql`
    SELECT id, partner1_id AS partner1Id, partner2_id AS partner2Id FROM families WHERE deleted_at IS NULL`);
  const childLinks = await db.all<{ familyId: string; personId: string }>(sql`
    SELECT family_id AS familyId, person_id AS personId FROM children`);
  return { families, childLinks };
}

/** Unconfirmed people whom no family link connects to anyone confirmed (see `unlinkedUnconfirmed`). */
export async function unlinkedUnconfirmedIds(db: FamilyDatabase): Promise<Set<string>> {
  const persons = await loadPeople(db);
  if (!persons.some((p) => p.unconfirmed)) return new Set();
  return unlinkedUnconfirmed({ persons, ...(await loadLinks(db)) });
}

/**
 * Marks the people just added who are not related to anyone confirmed, on
 * their own or through each other. Returns their ids. Does nothing when they
 * are the first people of the tree.
 *
 * For use in the transaction that adds them: the version stays 1, so undoing
 * the addition doesn't take the mark for a later edit.
 */
export async function markNewWithoutConfirmedLink(db: FamilyDatabase, newIds: readonly string[]): Promise<string[]> {
  const isNew = new Set(newIds);
  const persons = await loadPeople(db);
  if (persons.every((p) => isNew.has(p.id))) return [];
  const linked = new Set<string>();
  // Being related to someone unconfirmed shows nothing about this family.
  const known = persons.filter((p) => isNew.has(p.id) || !p.unconfirmed);
  for (const set of relatedSets({ persons: known, ...(await loadLinks(db)) })) {
    if (set.some((id) => !isNew.has(id))) for (const id of set) linked.add(id);
  }
  const marked = [...isNew].filter((id) => !linked.has(id));
  if (marked.length > 0) await db.run(sql`UPDATE persons SET unconfirmed = 1 WHERE id IN ${inJson(marked)}`);
  return marked;
}
