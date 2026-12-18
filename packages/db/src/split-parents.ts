import { sql } from 'drizzle-orm';
import type { FamilyDatabase } from './index';
import { rebuildClosureTable } from './closure-table';
import { refreshSummary } from './person-summary';

// Adding a father and then a mother one at a time used to give each of them a
// family of their own with the child in both, so the tree showed two separate
// single parents instead of a couple. This joins them.

export interface JoinedSplitParents {
  /** Children now in one family with both parents. */
  childIds: string[];
  /** Everyone whose relative counts may have changed. */
  personIds: string[];
}

interface SplitLink {
  childId: string;
  familyId: string;
  parentId: string;
  /** 1 or 2: which partner slot the parent holds in that family. */
  slot: 1 | 2;
  relationship: string;
  childOrder: number | null;
  validationStatus: string;
}

const BLOOD = new Set(['biological', 'unknown']);

/**
 * For every child who sits in exactly two families that each have a single
 * partner (two different people), put the child in one family with both.
 *
 * - The couple's family already exists: the child moves into it.
 * - One of the two families holds only this child: the other parent fills its
 *   empty slot, so nothing else in the tree changes.
 * - Both hold other children too: a couple family is created and only this
 *   child moves, so a half-sibling never gains a parent.
 *
 * Only confirmed links of blood (biological or unknown) are touched: an
 * adoptive or step parent in a family of their own is left as entered.
 * Families left with one partner and no children are soft-deleted when
 * nothing else refers to them. Idempotent.
 */
export async function joinSplitParents(db: FamilyDatabase): Promise<JoinedSplitParents> {
  const rows = await db.all<{
    child_id: string;
    family_id: string;
    partner1_id: string | null;
    partner2_id: string | null;
    rel1: string;
    rel2: string;
    child_order: number | null;
    validation_status: string;
  }>(sql`
    SELECT c.person_id AS child_id, f.id AS family_id, f.partner1_id, f.partner2_id,
           c.relationship_to_parent1 AS rel1, c.relationship_to_parent2 AS rel2,
           c.child_order, c.validation_status
    FROM children c
    JOIN families f ON f.id = c.family_id AND f.deleted_at IS NULL
    JOIN persons p ON p.id = c.person_id AND p.deleted_at IS NULL
    WHERE c.person_id IN (
      SELECT c2.person_id FROM children c2
      JOIN families f2 ON f2.id = c2.family_id AND f2.deleted_at IS NULL
      GROUP BY c2.person_id HAVING count(*) = 2
    )
    ORDER BY c.person_id, f.created_at, f.id
  `);

  const byChild = new Map<string, SplitLink[]>();
  const ok = new Map<string, boolean>();
  for (const r of rows) {
    const single = (r.partner1_id === null) !== (r.partner2_id === null);
    const slot: 1 | 2 = r.partner1_id ? 1 : 2;
    const relationship = slot === 1 ? r.rel1 : r.rel2;
    const usable = single && r.validation_status === 'confirmed' && BLOOD.has(relationship);
    ok.set(r.child_id, (ok.get(r.child_id) ?? true) && usable);
    if (!usable) continue;
    const links = byChild.get(r.child_id) ?? [];
    links.push({
      childId: r.child_id,
      familyId: r.family_id,
      parentId: (r.partner1_id ?? r.partner2_id)!,
      slot,
      relationship,
      childOrder: r.child_order,
      validationStatus: r.validation_status,
    });
    byChild.set(r.child_id, links);
  }

  const childIds: string[] = [];
  const personIds = new Set<string>();
  const touchedFamilies = new Set<string>();
  const now = new Date().toISOString();

  for (const [childId, links] of byChild) {
    if (!ok.get(childId) || links.length !== 2) continue;
    const [a, b] = links;
    if (a.parentId === b.parentId) continue;

    // Keep each parent's slot unless both sit in the same one; then the
    // second goes to the free slot.
    const slotA = a.slot;
    const slotB: 1 | 2 = b.slot === a.slot ? (a.slot === 1 ? 2 : 1) : b.slot;
    const rel = (slot: 1 | 2) => (slot === slotA ? a.relationship : b.relationship);

    const [couple] = await db.all<{ id: string }>(sql`
      SELECT id FROM families
      WHERE deleted_at IS NULL
        AND ((partner1_id = ${a.parentId} AND partner2_id = ${b.parentId})
          OR (partner1_id = ${b.parentId} AND partner2_id = ${a.parentId}))
      LIMIT 1
    `);
    const kidsIn = async (familyId: string) => {
      const [{ n }] = await db.all<{ n: number }>(
        sql`SELECT count(*) AS n FROM children WHERE family_id = ${familyId}`,
      );
      return n;
    };

    let target: string;
    if (couple) {
      target = couple.id;
    } else if ((await kidsIn(a.familyId)) === 1 || (await kidsIn(b.familyId)) === 1) {
      // Fill the empty slot of a family that holds only this child.
      const keep = (await kidsIn(a.familyId)) === 1 ? a : b;
      const other = keep === a ? b : a;
      const otherSlot: 1 | 2 = keep.slot === 1 ? 2 : 1;
      target = keep.familyId;
      await db.run(
        otherSlot === 1
          ? sql`UPDATE families SET partner1_id = ${other.parentId}, updated_at = ${now} WHERE id = ${target}`
          : sql`UPDATE families SET partner2_id = ${other.parentId}, updated_at = ${now} WHERE id = ${target}`,
      );
      await db.run(
        otherSlot === 1
          ? sql`UPDATE children SET relationship_to_parent1 = ${other.relationship} WHERE family_id = ${target} AND person_id = ${childId}`
          : sql`UPDATE children SET relationship_to_parent2 = ${other.relationship} WHERE family_id = ${target} AND person_id = ${childId}`,
      );
      await db.run(sql`DELETE FROM children WHERE family_id = ${other.familyId} AND person_id = ${childId}`);
      touchedFamilies.add(other.familyId);
      childIds.push(childId);
      personIds.add(childId).add(a.parentId).add(b.parentId);
      continue;
    } else {
      target = crypto.randomUUID();
      const p1 = slotA === 1 ? a.parentId : b.parentId;
      const p2 = slotA === 1 ? b.parentId : a.parentId;
      await db.run(sql`
        INSERT INTO families (id, partner1_id, partner2_id, relationship_type, validation_status, created_at, updated_at)
        VALUES (${target}, ${p1}, ${p2}, 'unknown', 'confirmed', ${now}, ${now})
      `);
    }

    // Move the child into the couple's family from both single families.
    const r1 = rel(1);
    const r2 = rel(2);
    const order = a.childOrder ?? b.childOrder;
    await db.run(sql`DELETE FROM children WHERE person_id = ${childId} AND family_id IN (${a.familyId}, ${b.familyId})`);
    await db.run(sql`
      INSERT INTO children (id, family_id, person_id, child_order, relationship_to_parent1, relationship_to_parent2, validation_status, created_at)
      VALUES (${crypto.randomUUID()}, ${target}, ${childId}, ${order}, ${r1}, ${r2}, 'confirmed', ${now})
      ON CONFLICT (family_id, person_id) DO NOTHING
    `);
    touchedFamilies.add(a.familyId).add(b.familyId);
    childIds.push(childId);
    personIds.add(childId).add(a.parentId).add(b.parentId);
  }

  // A family left with one partner and no children holds no relationship.
  for (const familyId of touchedFamilies) {
    await db.run(sql`
      UPDATE families SET deleted_at = ${now}, updated_at = ${now}
      WHERE id = ${familyId} AND deleted_at IS NULL
        AND (partner1_id IS NULL OR partner2_id IS NULL)
        AND NOT EXISTS (SELECT 1 FROM children WHERE family_id = ${familyId})
        AND NOT EXISTS (SELECT 1 FROM events WHERE family_id = ${familyId})
        AND NOT EXISTS (SELECT 1 FROM source_citations WHERE family_id = ${familyId})
    `);
  }

  return { childIds, personIds: [...personIds] };
}

/** Closure table and summaries after `joinSplitParents`. */
export async function repairAfterJoin(
  db: FamilyDatabase,
  { childIds, personIds }: JoinedSplitParents,
): Promise<void> {
  if (childIds.length === 0) return;
  await rebuildClosureTable(db);
  for (const id of personIds) await refreshSummary(db, id);
}
