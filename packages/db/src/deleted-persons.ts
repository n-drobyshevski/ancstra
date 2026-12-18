import { sql } from 'drizzle-orm';
import type { FamilyDatabase } from './index';
import { removeChildFromFamily } from './closure-table';
import { refreshSummary } from './person-summary';

// Deleting a person only stamps persons.deleted_at, so ON DELETE rules never
// fire. Without the two steps below the person stays behind as a ghost: a
// partner in families (counted as somebody's parent) and a row in the
// denormalized person_summary / ancestor_paths tables.

export interface UnlinkedRelatives {
  /** Living-record children whose parent families changed (closure re-walk). */
  childIds: string[];
  /** Everyone still in the tree whose relative counts changed. */
  personIds: string[];
  /** Families that held no relationship any more and were soft-deleted. */
  dissolvedFamilyIds: string[];
}

const DELETED = sql`(SELECT id FROM persons WHERE deleted_at IS NOT NULL)`;

/** One bound parameter however long the list is. */
const inJson = (ids: string[]) => sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;

/**
 * Remove every family link that points at a soft-deleted person.
 *
 * Partner slots are cleared and the person's own child links are deleted. A
 * family left without a relationship (one partner and no children, or one
 * child and no partners) is soft-deleted, unless it carries events or
 * citations. Siblings keep their shared family when both parents are gone.
 *
 * Covers all deleted persons, not just the latest, so it is idempotent. Run it
 * in the same transaction as the delete, then pass the result to
 * `repairAfterUnlink`.
 */
export async function unlinkDeletedPersons(db: FamilyDatabase): Promise<UnlinkedRelatives> {
  const affected = await db.all<{ id: string }>(sql`
    SELECT f.id FROM families f
    WHERE f.deleted_at IS NULL
      AND (
        f.partner1_id IN ${DELETED}
        OR f.partner2_id IN ${DELETED}
        OR EXISTS (
          SELECT 1 FROM children c
          WHERE c.family_id = f.id AND c.person_id IN ${DELETED}
        )
      )
  `);
  if (affected.length === 0) return { childIds: [], personIds: [], dissolvedFamilyIds: [] };

  const familyIds = affected.map((f) => f.id);
  const now = new Date().toISOString();

  await db.run(sql`
    UPDATE families SET partner1_id = NULL, updated_at = ${now}
    WHERE id IN ${inJson(familyIds)} AND partner1_id IN ${DELETED}
  `);
  await db.run(sql`
    UPDATE families SET partner2_id = NULL, updated_at = ${now}
    WHERE id IN ${inJson(familyIds)} AND partner2_id IN ${DELETED}
  `);
  await db.run(sql`
    DELETE FROM children
    WHERE family_id IN ${inJson(familyIds)} AND person_id IN ${DELETED}
  `);

  // Read before dissolving: these links are about to go.
  const childRows = await db.all<{ id: string }>(sql`
    SELECT DISTINCT person_id AS id FROM children WHERE family_id IN ${inJson(familyIds)}
  `);
  const partnerRows = await db.all<{ id: string }>(sql`
    SELECT partner1_id AS id FROM families
    WHERE id IN ${inJson(familyIds)} AND partner1_id IS NOT NULL
    UNION
    SELECT partner2_id FROM families
    WHERE id IN ${inJson(familyIds)} AND partner2_id IS NOT NULL
  `);

  const hollow = await db.all<{ id: string }>(sql`
    SELECT f.id FROM families f
    WHERE f.id IN ${inJson(familyIds)}
      AND (f.partner1_id IS NOT NULL) + (f.partner2_id IS NOT NULL)
        + (SELECT COUNT(*) FROM children c WHERE c.family_id = f.id) <= 1
      AND NOT EXISTS (SELECT 1 FROM events e WHERE e.family_id = f.id)
      AND NOT EXISTS (SELECT 1 FROM source_citations s WHERE s.family_id = f.id)
  `);
  const dissolvedFamilyIds = hollow.map((f) => f.id);
  if (dissolvedFamilyIds.length > 0) {
    await db.run(sql`DELETE FROM children WHERE family_id IN ${inJson(dissolvedFamilyIds)}`);
    await db.run(sql`
      UPDATE families SET deleted_at = ${now}, updated_at = ${now}
      WHERE id IN ${inJson(dissolvedFamilyIds)}
    `);
  }

  const childIds = childRows.map((r) => r.id);
  return {
    childIds,
    personIds: [...new Set([...childIds, ...partnerRows.map((r) => r.id)])],
    dissolvedFamilyIds,
  };
}

/**
 * Bring ancestor_paths and person_summary in line after
 * `unlinkDeletedPersons`. Also drops any row a deleted person still has in
 * either table, so it is worth calling even when no link was removed.
 */
export async function repairAfterUnlink(
  db: FamilyDatabase,
  { childIds, personIds }: Pick<UnlinkedRelatives, 'childIds' | 'personIds'>,
): Promise<void> {
  await db.run(sql`
    DELETE FROM ancestor_paths
    WHERE ancestor_id IN ${DELETED} OR descendant_id IN ${DELETED}
  `);
  await db.run(sql`DELETE FROM person_summary WHERE person_id IN ${DELETED}`);

  // Paths that ran through a deleted person (grandparent → child) are only
  // found by re-walking the child's remaining links. The family argument is
  // not used for that, and the child may have left several families.
  for (const childId of childIds) {
    await removeChildFromFamily(db, '', childId);
  }
  for (const personId of personIds) {
    await refreshSummary(db, personId);
  }
}
