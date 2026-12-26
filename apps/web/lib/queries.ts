import { eq, and, or, isNull, inArray, sql } from 'drizzle-orm';
import {
  type Database,
  persons,
  personNames,
  events,
  families,
  children,
  addChildToFamily,
  removeChildFromFamily,
  refreshRelatedSummaries,
} from '@ancstra/db';
import { proposalEvidence } from '@ancstra/research';
import type {
  LivingSource,
  PersonDetail,
  PersonListItem,
  Event as EventType,
  TreeData,
  FamilyRecord,
  ChildLink,
  RuledOutPerson,
} from '@ancstra/shared';
import { normalizeName, sqlNameFoldExpr } from '@ancstra/shared/name-normalize';
import { RELATIVE_FACT_TYPES_SQL } from './research/relative-fact-types-sql';
// ---------------------------------------------------------------------------
// Exported: Full-text search for persons (FTS5 with LIKE fallback)
// ---------------------------------------------------------------------------
export async function searchPersonsFts(
  db: Database,
  query: string,
  limit: number = 10,
): Promise<PersonListItem[]> {
  // Same normaliser as the index side (persons_fts in @ancstra/db): lower-case,
  // ё → е, Latin diacritics folded, whitespace collapsed.
  const sanitized = normalizeName(query.replace(/['"*()]/g, ''));
  if (!sanitized) return [];

  // Try FTS5 first, fall back to LIKE if the virtual table doesn't exist
  try {
    // Each word becomes a quoted prefix term ("петр"*), so hyphens, colons or
    // other punctuation in a name cannot break the MATCH syntax.
    const matchExpr = sanitized
      .split(' ')
      .filter(Boolean)
      .map((w) => `"${w}"*`)
      .join(' ');

    if (!matchExpr) return [];

    const rows = await db.all<{
      id: string;
      sex: string;
      isLiving: number;
      givenName: string;
      surname: string;
      birthDate: string | null;
      deathDate: string | null;
    }>(sql`
      SELECT p.id, p.sex, p.is_living as isLiving,
             pn.given_name as givenName, pn.surname,
             ps.birth_date as birthDate, ps.death_date as deathDate
      FROM persons_fts
      JOIN person_names pn ON pn.rowid = persons_fts.rowid
      JOIN persons p ON p.id = pn.person_id
      LEFT JOIN person_summary ps ON ps.person_id = p.id
      WHERE persons_fts MATCH ${matchExpr}
        AND p.deleted_at IS NULL
        AND p.ruled_out_at IS NULL
        AND pn.is_primary = 1
      ORDER BY bm25(persons_fts)
      LIMIT ${limit}
    `);

    return rows.map((row): PersonListItem => ({
      id: row.id,
      givenName: row.givenName,
      surname: row.surname,
      sex: row.sex as 'M' | 'F' | 'U',
      isLiving: Boolean(row.isLiving),
      birthDate: row.birthDate ?? null,
      deathDate: row.deathDate ?? null,
    }));
  } catch (err) {
    // FTS5 not available — fall back to LIKE search
    console.warn(
      '[search] FTS5 query failed, falling back to LIKE search.',
      err instanceof Error ? err.message : err,
    );
  }

  return searchPersonsLike(db, sanitized, limit);
}

// ---------------------------------------------------------------------------
// Private: LIKE-based fallback search (works on all SQLite backends)
// ---------------------------------------------------------------------------
async function searchPersonsLike(
  db: Database,
  query: string,
  limit: number,
): Promise<PersonListItem[]> {
  // SQLite LIKE only ignores case for ASCII, so for Cyrillic try the
  // normalised query in lower, Title and UPPER case against columns with the
  // shared character folds (ё → е, ...) applied. Latin diacritics are not
  // folded on this path (José needs "jos" or "José").
  const variants = Array.from(
    new Set([
      query,
      query.replace(/(^|\s)(\S)/gu, (_m, sp: string, ch: string) => sp + ch.toUpperCase()),
      query.toUpperCase(),
    ]),
  );
  const givenCol = sql.raw(sqlNameFoldExpr('pn.given_name'));
  const surnameCol = sql.raw(sqlNameFoldExpr('pn.surname'));
  const matchAny = sql.join(
    variants.flatMap((v) => {
      const pattern = `%${v}%`;
      return [sql`${givenCol} LIKE ${pattern}`, sql`${surnameCol} LIKE ${pattern}`];
    }),
    sql` OR `,
  );

  const rows = await db.all<{
    id: string;
    sex: string;
    isLiving: number;
    givenName: string;
    surname: string;
    birthDate: string | null;
    deathDate: string | null;
  }>(sql`
    SELECT p.id, p.sex, p.is_living as isLiving,
           pn.given_name as givenName, pn.surname,
           ps.birth_date as birthDate, ps.death_date as deathDate
    FROM person_names pn
    JOIN persons p ON p.id = pn.person_id
    LEFT JOIN person_summary ps ON ps.person_id = p.id
    WHERE (${matchAny})
      AND p.deleted_at IS NULL
      AND p.ruled_out_at IS NULL
      AND pn.is_primary = 1
    ORDER BY pn.surname, pn.given_name
    LIMIT ${limit}
  `);

  return rows.map((row): PersonListItem => ({
    id: row.id,
    givenName: row.givenName,
    surname: row.surname,
    sex: row.sex as 'M' | 'F' | 'U',
    isLiving: Boolean(row.isLiving),
    birthDate: row.birthDate ?? null,
    deathDate: row.deathDate ?? null,
  }));
}

// ---------------------------------------------------------------------------
// Private helper: batch-fetch PersonListItems from person_summary
// ---------------------------------------------------------------------------
export async function getPersonListItemsBatch(
  db: Database,
  personIds: string[],
): Promise<Map<string, PersonListItem>> {
  if (personIds.length === 0) return new Map();

  const rows = await db.all<{
    person_id: string;
    given_name: string;
    surname: string;
    sex: string;
    is_living: number;
    birth_date: string | null;
    death_date: string | null;
  }>(sql`
    SELECT person_id, given_name, surname, sex, is_living, birth_date, death_date
    FROM person_summary
    WHERE person_id IN (${sql.join(personIds.map((id) => sql`${id}`), sql`, `)})
  `);

  const map = new Map<string, PersonListItem>();
  for (const r of rows) {
    map.set(r.person_id, {
      id: r.person_id,
      givenName: r.given_name,
      surname: r.surname,
      sex: r.sex as 'M' | 'F' | 'U',
      isLiving: Boolean(r.is_living),
      birthDate: r.birth_date,
      deathDate: r.death_date,
    });
  }
  return map;
}

// ---------------------------------------------------------------------------
// Exported: find family IDs where person appears as a child
// ---------------------------------------------------------------------------
export async function findFamiliesAsChild(
  db: Database,
  personId: string,
): Promise<string[]> {
  const rows = await db
    .select({ familyId: children.familyId })
    .from(children)
    .where(eq(children.personId, personId))
    .all();

  return rows.map((r) => r.familyId);
}

// ---------------------------------------------------------------------------
// Exported: find family IDs where person appears as partner1 or partner2
// ---------------------------------------------------------------------------
export async function findFamiliesAsPartner(
  db: Database,
  personId: string,
): Promise<string[]> {
  const rows = await db
    .select({ id: families.id })
    .from(families)
    .where(
      and(
        or(
          eq(families.partner1Id, personId),
          eq(families.partner2Id, personId),
        ),
        isNull(families.deletedAt),
      ),
    )
    .all();

  return rows.map((r) => r.id);
}

// ---------------------------------------------------------------------------
// Exported: find or create a family record where `parentId` is a partner.
// Returns the existing family if one already lists `parentId` as partner1 or
// partner2 (regardless of the other slot). Otherwise creates a new
// single-parent family with `parentId` in partner1.
//
// Used by parent-child write paths to prevent each "add child" call from
// minting a new families row for the same parent.
// ---------------------------------------------------------------------------
export async function findOrCreateFamilyForParent(
  db: Database,
  parentId: string,
): Promise<string> {
  const existing = await findFamiliesAsPartner(db, parentId);
  if (existing.length > 0) return existing[0];

  const familyId = crypto.randomUUID();
  await db.insert(families)
    .values({ id: familyId, partner1Id: parentId })
    .run();
  return familyId;
}

// ---------------------------------------------------------------------------
// Exported: find or create a family from a partner specification, with full
// dedup. Both-partner inserts dedup on the unordered pair (either direction).
// Single-partner inserts dedup on any active family where the named partner
// already appears as partner1 or partner2 — this is what prevents a "create
// single-parent family" UI flow from minting a fresh row each time the user
// re-opens the dialog.
// ---------------------------------------------------------------------------
export interface FamilyPartnerSpec {
  partner1Id?: string | null;
  partner2Id?: string | null;
  relationshipType?: 'married' | 'civil_union' | 'domestic_partner' | 'unmarried' | 'unknown';
}

export async function findOrCreateFamilyByPartners(
  db: Database,
  spec: FamilyPartnerSpec,
): Promise<{ familyId: string; created: boolean }> {
  const p1 = spec.partner1Id ?? null;
  const p2 = spec.partner2Id ?? null;

  if (p1 && p2) {
    const [existing] = await db
      .select({ id: families.id })
      .from(families)
      .where(
        and(
          isNull(families.deletedAt),
          or(
            and(eq(families.partner1Id, p1), eq(families.partner2Id, p2)),
            and(eq(families.partner1Id, p2), eq(families.partner2Id, p1)),
          ),
        ),
      )
      .all();
    if (existing) return { familyId: existing.id, created: false };
  } else {
    const onePartner = p1 ?? p2;
    if (onePartner) {
      const partnerFams = await findFamiliesAsPartner(db, onePartner);
      if (partnerFams.length > 0) {
        return { familyId: partnerFams[0], created: false };
      }
    }
  }

  const familyId = crypto.randomUUID();
  await db.insert(families)
    .values({
      id: familyId,
      partner1Id: p1,
      partner2Id: p2,
      relationshipType: spec.relationshipType ?? 'unknown',
      validationStatus: 'confirmed',
    })
    .run();
  return { familyId, created: true };
}

// ---------------------------------------------------------------------------
// Exported: soft-delete a family record if it is now an empty container
// (zero or one partners AND no remaining children). Two-partner families
// without children are kept — they may legitimately represent a marriage
// record where no children have been entered yet.
//
// Returns true when a soft-delete actually happened, false otherwise.
// Use after removing a child link or soft-deleting a partner person to keep
// the families table from accumulating dangling stubs.
// ---------------------------------------------------------------------------
export async function softDeleteFamilyIfEmpty(
  db: Database,
  familyId: string,
): Promise<boolean> {
  const [fam] = await db
    .select({
      id: families.id,
      partner1Id: families.partner1Id,
      partner2Id: families.partner2Id,
      deletedAt: families.deletedAt,
    })
    .from(families)
    .where(eq(families.id, familyId))
    .all();

  if (!fam || fam.deletedAt) return false;

  // Both partners present → keep, even childless (marriage-only record).
  if (fam.partner1Id && fam.partner2Id) return false;

  const [{ kids }] = await db
    .select({ kids: sql<number>`count(*)` })
    .from(children)
    .where(eq(children.familyId, familyId))
    .all();

  if (kids > 0) return false;

  const now = new Date().toISOString();
  await db.update(families)
    .set({ deletedAt: now, updatedAt: now })
    .where(eq(families.id, familyId))
    .run();
  return true;
}

// ---------------------------------------------------------------------------
// Exported: link a child to a parent's family, reusing an existing one if the
// parent already has a family record. Idempotent: calling twice with the same
// (parent, child) is a no-op for the second call.
//
// Returns `childLinked: true` only when the children row was actually
// inserted, so the caller can run closure-table updates conditionally.
// ---------------------------------------------------------------------------
export interface LinkChildResult {
  familyId: string;
  /** True when a children row was inserted or moved (closure work needed). */
  childLinked: boolean;
  /** Family the child was moved out of, if any. Its closure paths must be
   *  re-walked and the family soft-deleted when it is left empty. */
  movedFromFamilyId?: string;
  /** Children whose family gained `parentId` as a partner (slot filled).
   *  Each needs closure paths from the new parent. */
  slotFilledChildIds?: string[];
}

export class TooManyParentsError extends Error {
  constructor() {
    super('This person already has two parents');
    this.name = 'TooManyParentsError';
  }
}

interface ActiveFamilyRow {
  id: string;
  partner1Id: string | null;
  partner2Id: string | null;
}

async function activeFamiliesOfChild(db: Database, childId: string): Promise<ActiveFamilyRow[]> {
  return db
    .select({ id: families.id, partner1Id: families.partner1Id, partner2Id: families.partner2Id })
    .from(children)
    .innerJoin(families, eq(families.id, children.familyId))
    .where(and(eq(children.personId, childId), isNull(families.deletedAt)))
    .all();
}

export async function findCoupleFamily(db: Database, a: string, b: string): Promise<string | null> {
  const [row] = await db
    .select({ id: families.id })
    .from(families)
    .where(
      and(
        isNull(families.deletedAt),
        or(
          and(eq(families.partner1Id, a), eq(families.partner2Id, b)),
          and(eq(families.partner1Id, b), eq(families.partner2Id, a)),
        ),
      ),
    )
    .all();
  return row?.id ?? null;
}

/** Move one child link between families, keeping its review status and
 *  sibling order. No-op insert if the target already holds the child. */
async function moveChildLink(
  db: Database,
  fromFamilyId: string,
  toFamilyId: string,
  childId: string,
): Promise<void> {
  const [row] = await db
    .select({ validationStatus: children.validationStatus, childOrder: children.childOrder })
    .from(children)
    .where(and(eq(children.familyId, fromFamilyId), eq(children.personId, childId)))
    .all();
  await db.delete(children)
    .where(and(eq(children.familyId, fromFamilyId), eq(children.personId, childId)))
    .run();
  await db.insert(children)
    .values({
      familyId: toFamilyId,
      personId: childId,
      ...(row ? { validationStatus: row.validationStatus, childOrder: row.childOrder } : {}),
    })
    .onConflictDoNothing()
    .run();
}

async function childIdsOf(db: Database, familyId: string): Promise<string[]> {
  const rows = await db
    .select({ personId: children.personId })
    .from(children)
    .where(eq(children.familyId, familyId))
    .all();
  return rows.map((r) => r.personId);
}

// ---------------------------------------------------------------------------
// Exported: link a child to a parent.
//
// The child's existing parent families decide where the link goes, so that
// linking a mother and a father one at a time yields ONE couple family
// instead of two single-parent families:
//   - parent already a partner of one of the child's families → no-op;
//   - child already has two parents → TooManyParentsError;
//   - child has one parent P (in family F with an open slot):
//       · a couple family (P, parent) exists → move the child into it;
//       · F holds only this child → fill F's open slot with `parent`;
//       · F holds siblings too → create the couple family (P, parent) and
//         move only this child, so siblings never gain a parent silently;
//   - child's family has no partners (sibling-only family) → fill a slot:
//     siblings share parents by definition;
//   - child has no family → reuse the parent's family (legacy behaviour).
//
// Idempotent. Callers run closure-table updates from the returned fields.
// ---------------------------------------------------------------------------
export async function linkChildToParent(
  db: Database,
  parentId: string,
  childId: string,
): Promise<LinkChildResult> {
  const childFams = await activeFamiliesOfChild(db, childId);

  const already = childFams.find((f) => f.partner1Id === parentId || f.partner2Id === parentId);
  if (already) return { familyId: already.id, childLinked: false };

  const existingParents = new Set<string>();
  for (const f of childFams) {
    if (f.partner1Id) existingParents.add(f.partner1Id);
    if (f.partner2Id) existingParents.add(f.partner2Id);
  }
  if (existingParents.size >= 2) throw new TooManyParentsError();

  // A family with one parent comes first: the new parent completes it. The
  // other kind only records who is whose sibling (see lib/family/link-parent).
  const open = childFams.filter((f) => !f.partner1Id || !f.partner2Id);
  const openFamily = open.find((f) => f.partner1Id || f.partner2Id) ?? open[0];

  if (openFamily) {
    const otherParent = openFamily.partner1Id ?? openFamily.partner2Id;
    const fillSlot = async () => {
      const slot = openFamily.partner1Id ? { partner2Id: parentId } : { partner1Id: parentId };
      await db.update(families)
        .set({ ...slot, updatedAt: new Date().toISOString() })
        .where(eq(families.id, openFamily.id))
        .run();
      return {
        familyId: openFamily.id,
        childLinked: true,
        slotFilledChildIds: await childIdsOf(db, openFamily.id),
      };
    };

    // Family with no partners: everyone in it is a sibling, so they share
    // the new parent.
    if (!otherParent) return fillSlot();

    const couple = await findCoupleFamily(db, otherParent, parentId);
    const siblings = (await childIdsOf(db, openFamily.id)).filter((id) => id !== childId);
    if (!couple && siblings.length === 0) return fillSlot();

    let targetFamilyId = couple;
    if (!targetFamilyId) {
      targetFamilyId = crypto.randomUUID();
      await db.insert(families)
        .values({ id: targetFamilyId, partner1Id: otherParent, partner2Id: parentId })
        .run();
    }
    await moveChildLink(db, openFamily.id, targetFamilyId, childId);
    return { familyId: targetFamilyId, childLinked: true, movedFromFamilyId: openFamily.id };
  }

  const familyId = await findOrCreateFamilyForParent(db, parentId);

  const [existing] = await db
    .select({ id: children.id })
    .from(children)
    .where(and(eq(children.familyId, familyId), eq(children.personId, childId)))
    .all();

  if (existing) return { familyId, childLinked: false };

  await db.insert(children)
    .values({ familyId, personId: childId })
    .run();

  return { familyId, childLinked: true };
}

/**
 * Closure-table and summary work after `linkChildToParent`: everything a
 * caller needs once the families rows have changed. A no-op when nothing was
 * linked.
 */
export async function applyChildLink(
  db: Database,
  result: LinkChildResult,
  parentId: string,
  childId: string,
): Promise<void> {
  if (!result.childLinked) return;
  if (result.movedFromFamilyId) {
    // The old children row is gone and the new one exists; the re-walk
    // rebuilds the child's ancestor paths through the new family.
    await removeChildFromFamily(db, result.movedFromFamilyId, childId);
    await softDeleteFamilyIfEmpty(db, result.movedFromFamilyId);
  }
  const childIds = result.slotFilledChildIds ?? [childId];
  for (const id of childIds) await addChildToFamily(db, result.familyId, id);
  await refreshRelatedSummaries(db, childIds, [parentId]);
}

// ---------------------------------------------------------------------------
// Exported: after two people are linked as partners, move the children they
// were each linked to separately (one single-parent family per parent) into
// their couple family. Only children present in BOTH partners' single-parent
// families move: a child known to only one partner may be a step-child and
// is left alone.
// ---------------------------------------------------------------------------
export async function mergeSharedChildrenIntoCouple(
  db: Database,
  coupleFamilyId: string,
): Promise<{ movedChildIds: string[]; sourceFamilyIds: string[] }> {
  const [couple] = await db
    .select({ partner1Id: families.partner1Id, partner2Id: families.partner2Id })
    .from(families)
    .where(and(eq(families.id, coupleFamilyId), isNull(families.deletedAt)))
    .all();
  if (!couple?.partner1Id || !couple.partner2Id) return { movedChildIds: [], sourceFamilyIds: [] };

  const singleFamiliesOf = async (personId: string) =>
    db
      .select({ id: families.id })
      .from(families)
      .where(
        and(
          isNull(families.deletedAt),
          or(
            and(eq(families.partner1Id, personId), isNull(families.partner2Id)),
            and(eq(families.partner2Id, personId), isNull(families.partner1Id)),
          ),
        ),
      )
      .all();

  const famsA = (await singleFamiliesOf(couple.partner1Id)).map((f) => f.id);
  const famsB = (await singleFamiliesOf(couple.partner2Id)).map((f) => f.id);
  if (famsA.length === 0 || famsB.length === 0) return { movedChildIds: [], sourceFamilyIds: [] };

  const kidsIn = async (familyIds: string[]) => {
    const rows = await db
      .select({ personId: children.personId, familyId: children.familyId })
      .from(children)
      .where(inArray(children.familyId, familyIds))
      .all();
    return rows;
  };
  const rowsA = await kidsIn(famsA);
  const rowsB = await kidsIn(famsB);
  const inB = new Set(rowsB.map((r) => r.personId));
  const shared = [...new Set(rowsA.map((r) => r.personId).filter((id) => inB.has(id)))];
  if (shared.length === 0) return { movedChildIds: [], sourceFamilyIds: [] };

  const sourceFamilyIds = new Set<string>();
  for (const r of [...rowsA, ...rowsB]) {
    if (!shared.includes(r.personId)) continue;
    sourceFamilyIds.add(r.familyId);
    await moveChildLink(db, r.familyId, coupleFamilyId, r.personId);
  }
  return { movedChildIds: shared, sourceFamilyIds: [...sourceFamilyIds] };
}

// ---------------------------------------------------------------------------
// Exported: children of `parentId` who have no other parent in the tree —
// the ones in `parentId`'s single-parent families with no second parent
// family. After two people are linked as partners, the UI offers to make the
// new partner their parent too (it can't assume it: they may be step-children).
// ---------------------------------------------------------------------------
export async function childrenWithOnlyParent(db: Database, parentId: string): Promise<string[]> {
  const rows = await db.all<{ person_id: string }>(sql`
    SELECT DISTINCT c.person_id FROM children c
    JOIN families f ON f.id = c.family_id AND f.deleted_at IS NULL
    JOIN persons p ON p.id = c.person_id AND p.deleted_at IS NULL
    WHERE ((f.partner1_id = ${parentId} AND f.partner2_id IS NULL)
        OR (f.partner2_id = ${parentId} AND f.partner1_id IS NULL))
      AND NOT EXISTS (
        SELECT 1 FROM children c2
        JOIN families f2 ON f2.id = c2.family_id AND f2.deleted_at IS NULL
        WHERE c2.person_id = c.person_id AND f2.id <> f.id
      )
  `);
  return rows.map((r) => r.person_id);
}

// ---------------------------------------------------------------------------
// Exported: link two persons as siblings via a shared parent family
//
// If `personId` already has a parent family, `siblingId` is added as a child
// to the first such family. Otherwise an "unknown-parents" family (both
// partners null) is created and both persons are linked as children. Idempotent
// on the (familyId, siblingId) child link.
// ---------------------------------------------------------------------------
export async function addSibling(
  db: Database,
  personId: string,
  siblingId: string,
): Promise<{ familyId: string; alreadyLinked: boolean }> {
  const existingFamilyIds = await findFamiliesAsChild(db, personId);

  let familyId: string;

  if (existingFamilyIds.length > 0) {
    familyId = existingFamilyIds[0];
  } else {
    familyId = crypto.randomUUID();
    await db.insert(families)
      .values({ id: familyId })
      .run();
    await db.insert(children)
      .values({ familyId, personId })
      .run();
  }

  const [existing] = await db
    .select({ id: children.id })
    .from(children)
    .where(and(eq(children.familyId, familyId), eq(children.personId, siblingId)))
    .all();

  if (existing) {
    return { familyId, alreadyLinked: true };
  }

  await db.insert(children)
    .values({ familyId, personId: siblingId })
    .run();

  return { familyId, alreadyLinked: false };
}

// ---------------------------------------------------------------------------
// Exported: assemble a full PersonDetail — the single source of truth
// ---------------------------------------------------------------------------
export async function assemblePersonDetail(
  db: Database,
  personId: string,
): Promise<PersonDetail | null> {
  // 1. Person + primary name
  const person = await db
    .select()
    .from(persons)
    .where(and(eq(persons.id, personId), isNull(persons.deletedAt)))
    .get();

  if (!person) return null;

  const primaryName = await db
    .select()
    .from(personNames)
    .where(
      and(
        eq(personNames.personId, personId),
        eq(personNames.isPrimary, true),
      ),
    )
    .get();

  // 2. Spouses: batch-fetch all families where person is a partner
  const partnerFamilyIds = await findFamiliesAsPartner(db, personId);

  const partnerFamilyRecords = new Map<
    string,
    { partner1Id: string | null; partner2Id: string | null }
  >();
  const spouseIds: string[] = [];

  if (partnerFamilyIds.length > 0) {
    const famRows = await db
      .select({ id: families.id, partner1Id: families.partner1Id, partner2Id: families.partner2Id })
      .from(families)
      .where(and(inArray(families.id, partnerFamilyIds), isNull(families.deletedAt)))
      .all();

    for (const fam of famRows) {
      partnerFamilyRecords.set(fam.id, fam);
      if (fam.partner1Id && fam.partner1Id !== personId && !spouseIds.includes(fam.partner1Id)) {
        spouseIds.push(fam.partner1Id);
      }
      if (fam.partner2Id && fam.partner2Id !== personId && !spouseIds.includes(fam.partner2Id)) {
        spouseIds.push(fam.partner2Id);
      }
    }
  }

  // 3. Parents: batch-fetch families where person is a child
  const childFamilyIds = await findFamiliesAsChild(db, personId);
  const parentIds: string[] = [];

  if (childFamilyIds.length > 0) {
    const parentFamRows = await db
      .select({ partner1Id: families.partner1Id, partner2Id: families.partner2Id })
      .from(families)
      .where(inArray(families.id, childFamilyIds))
      .all();

    for (const fam of parentFamRows) {
      for (const pid of [fam.partner1Id, fam.partner2Id]) {
        if (pid && !parentIds.includes(pid)) parentIds.push(pid);
      }
    }
  }

  // 4. Children: batch-fetch all child links for partner families
  const childPersonIds: string[] = [];
  const childFamilyChildRows = new Map<string, string[]>();

  if (partnerFamilyIds.length > 0) {
    const allChildRows = await db
      .select({ familyId: children.familyId, personId: children.personId })
      .from(children)
      .where(inArray(children.familyId, partnerFamilyIds))
      .all();

    for (const cr of allChildRows) {
      if (!partnerFamilyRecords.has(cr.familyId)) continue;
      const existing = childFamilyChildRows.get(cr.familyId) ?? [];
      existing.push(cr.personId);
      childFamilyChildRows.set(cr.familyId, existing);
      if (!childPersonIds.includes(cr.personId)) childPersonIds.push(cr.personId);
    }
  }

  // 4b. Siblings: other children of any of person's parent families
  const siblingIds: string[] = [];

  if (childFamilyIds.length > 0) {
    const siblingChildRows = await db
      .select({ personId: children.personId })
      .from(children)
      .where(inArray(children.familyId, childFamilyIds))
      .all();

    for (const cr of siblingChildRows) {
      if (cr.personId === personId) continue;
      if (!siblingIds.includes(cr.personId)) siblingIds.push(cr.personId);
    }
  }

  // 5. ONE batch query to person_summary for all related persons
  const allRelatedIds = [...new Set([...spouseIds, ...parentIds, ...childPersonIds, ...siblingIds])];
  const batchMap = await getPersonListItemsBatch(db, allRelatedIds);

  // 6. Distribute batch results into typed maps
  const spouseMap = new Map<string, PersonListItem>();
  for (const sid of spouseIds) {
    const item = batchMap.get(sid);
    if (item) spouseMap.set(sid, item);
  }

  const parentMap = new Map<string, PersonListItem>();
  for (const pid of parentIds) {
    const item = batchMap.get(pid);
    if (item) parentMap.set(pid, item);
  }

  const childMap = new Map<string, PersonListItem>();
  for (const cid of childPersonIds) {
    const item = batchMap.get(cid);
    if (item) childMap.set(cid, item);
  }

  const siblingMap = new Map<string, PersonListItem>();
  for (const sid of siblingIds) {
    const item = batchMap.get(sid);
    if (item) siblingMap.set(sid, item);
  }

  // 7. All events for person, ordered by dateSort ASC NULLS LAST
  const personEvents = await db
    .select()
    .from(events)
    .where(eq(events.personId, personId))
    .orderBy(sql`${events.dateSort} ASC NULLS LAST`)
    .all() as EventType[];

  // Extract birth/death info from events
  const birthEvent = personEvents.find((e) => e.eventType === 'birth');
  const deathEvent = personEvents.find((e) => e.eventType === 'death');

  return {
    id: person.id,
    sex: person.sex,
    isLiving: person.isLiving,
    livingSource: person.livingSource,
    privacyLevel: person.privacyLevel,
    notes: person.notes,
    createdAt: person.createdAt,
    updatedAt: person.updatedAt,
    version: person.version,
    unconfirmed: person.unconfirmed,
    ruledOut: person.ruledOutAt ? { at: person.ruledOutAt, reason: person.ruledOutReason } : null,
    givenName: primaryName?.givenName ?? '',
    surname: primaryName?.surname ?? '',
    prefix: primaryName?.prefix ?? null,
    suffix: primaryName?.suffix ?? null,
    birthDate: birthEvent?.dateOriginal ?? null,
    birthPlace: birthEvent?.placeText ?? null,
    deathDate: deathEvent?.dateOriginal ?? null,
    deathPlace: deathEvent?.placeText ?? null,
    spouses: Array.from(spouseMap.values()),
    parents: Array.from(parentMap.values()),
    children: Array.from(childMap.values()),
    siblings: Array.from(siblingMap.values()),
    events: personEvents,
  };
}

// ---------------------------------------------------------------------------
// Exported: fetch all tree data (persons + families + child links)
//
// Reads denormalized facets from person_summary in a single scan (vs the prior
// CTE+facets pattern that re-derived completeness/validation per row). All
// three sub-queries fire in parallel — wall time = max(slowest), not sum.
// ---------------------------------------------------------------------------
export async function getTreeData(db: Database): Promise<TreeData> {
  const [personRows, familyRows, childRows, ruledOutRows] = await Promise.all([
    db.all<{
      person_id: string;
      given_name: string;
      surname: string;
      sex: string;
      is_living: number;
      birth_date: string | null;
      birth_place: string | null;
      death_date: string | null;
      completeness: number;
      has_name: number;
      has_birth_event: number;
      has_birth_place: number;
      has_death_event: number;
      has_source: number;
      validation: 'confirmed' | 'proposed';
      sources_count: number;
      unconfirmed: number | null;
      living_source: LivingSource | null;
    }>(sql`
      SELECT
        ps.person_id, ps.given_name, ps.surname, ps.sex, ps.is_living,
        ps.birth_date, ps.death_date, ps.birth_place,
        ps.completeness, ps.validation, ps.sources_count,
        ps.has_name, ps.has_birth_event, ps.has_birth_place,
        ps.has_death_event, ps.has_source,
        p.unconfirmed, p.living_source
      FROM person_summary ps
      LEFT JOIN persons p ON p.id = ps.person_id
      WHERE p.deleted_at IS NULL AND p.ruled_out_at IS NULL
    `),
    db
      .select({
        id: families.id,
        partner1Id: families.partner1Id,
        partner2Id: families.partner2Id,
        relationshipType: families.relationshipType,
        validationStatus: families.validationStatus,
      })
      .from(families)
      .where(isNull(families.deletedAt))
      .all(),
    db
      .select({
        familyId: children.familyId,
        personId: children.personId,
        validationStatus: children.validationStatus,
        childOrder: children.childOrder,
      })
      .from(children)
      .all(),
    db.all<{ id: string }>(sql`SELECT id FROM persons WHERE ruled_out_at IS NOT NULL`),
  ]);
  const links = withoutPeople(familyRows as FamilyRecord[], childRows as ChildLink[], ruledOutRows.map((r) => r.id));

  const personsWithDates: PersonListItem[] = personRows.map((r) => ({
    id: r.person_id,
    givenName: r.given_name,
    surname: r.surname,
    sex: r.sex as 'M' | 'F' | 'U',
    isLiving: Boolean(r.is_living),
    livingSource: r.living_source,
    birthDate: r.birth_date,
    birthPlace: r.birth_place,
    deathDate: r.death_date,
    completeness: r.completeness ?? 0,
    validation: r.validation ?? 'confirmed',
    sourcesCount: r.sources_count ?? 0,
    hasName: Boolean(r.has_name),
    hasBirthEvent: Boolean(r.has_birth_event),
    hasBirthPlace: Boolean(r.has_birth_place),
    hasDeathEvent: Boolean(r.has_death_event),
    hasSource: Boolean(r.has_source),
    ...(r.unconfirmed ? { unconfirmed: true } : {}),
  }));

  return { persons: personsWithDates, ...links };
}

/** The links among everyone but these people. A family they leave with one person is no family any more. */
function withoutPeople(families: FamilyRecord[], childLinks: ChildLink[], personIds: string[]) {
  if (personIds.length === 0) return { families, childLinks };
  const out = new Set(personIds);
  const kids = new Map<string, number>();
  const touched = new Set<string>();
  for (const c of childLinks) {
    if (out.has(c.personId)) touched.add(c.familyId);
    else kids.set(c.familyId, (kids.get(c.familyId) ?? 0) + 1);
  }
  const gone = new Set<string>();
  const remaining = families.flatMap((f) => {
    const partner1Id = f.partner1Id && out.has(f.partner1Id) ? null : f.partner1Id;
    const partner2Id = f.partner2Id && out.has(f.partner2Id) ? null : f.partner2Id;
    if (partner1Id === f.partner1Id && partner2Id === f.partner2Id && !touched.has(f.id)) return [f];
    if (Number(Boolean(partner1Id)) + Number(Boolean(partner2Id)) + (kids.get(f.id) ?? 0) > 1) return [{ ...f, partner1Id, partner2Id }];
    gone.add(f.id);
    return [];
  });
  return { families: remaining, childLinks: childLinks.filter((c) => !out.has(c.personId) && !gone.has(c.familyId)) };
}

/** People somebody decided are not ours, latest decision first. */
export async function getRuledOutPeople(db: Database): Promise<RuledOutPerson[]> {
  const rows = await db.all<{
    id: string; given_name: string | null; surname: string | null; sex: 'M' | 'F' | 'U'; is_living: number;
    living_source: LivingSource | null; birth_date: string | null; death_date: string | null; birth_place: string | null;
    at: string; reason: string | null;
  }>(sql`
    SELECT p.id, ps.given_name, ps.surname, p.sex, p.is_living, p.living_source,
           ps.birth_date, ps.death_date, ps.birth_place, p.ruled_out_at AS at, p.ruled_out_reason AS reason
    FROM persons p LEFT JOIN person_summary ps ON ps.person_id = p.id
    WHERE p.ruled_out_at IS NOT NULL AND p.deleted_at IS NULL
    ORDER BY p.ruled_out_at DESC, ps.surname, ps.given_name, p.id
  `);
  return rows.map((r) => ({
    id: r.id,
    givenName: r.given_name ?? '',
    surname: r.surname ?? '',
    sex: r.sex,
    isLiving: Boolean(r.is_living),
    livingSource: r.living_source,
    birthDate: r.birth_date,
    deathDate: r.death_date,
    birthPlace: r.birth_place,
    ruledOutAt: r.at,
    reason: r.reason,
  }));
}

// ---------------------------------------------------------------------------
// Exported: pending proposed relationships (canvas overlay)
//
// Bundle A 2026-05-23: reads from factsheets + research_facts instead of the
// retired proposed_relationships table. AI proposeRelationship now materialises
// a draft factsheet (entityType='family_unit', status='draft') with one
// research_fact carrying the assertion (person_id = person1Id, fact_value =
// person2Id, extraction_method='ai_extracted'). The function name and the
// `ProposedRelationshipForCanvas` shape are preserved so the canvas overlay
// component needs no changes — a rename can land as a separate noise-only PR.
//
// The JOIN against `persons` skips assertions whose endpoints have been
// soft-deleted.
// ---------------------------------------------------------------------------
export interface ProposedRelationshipForCanvas {
  id: string;
  person1Id: string;
  person2Id: string;
  relationshipType: 'parent_child' | 'partner' | 'sibling';
  sourceType:
    | 'familysearch'
    | 'nara'
    | 'ai_suggestion'
    | 'record_match'
    | 'ocr_extraction'
    | 'user_proposal';
  confidence: number | null;
  /** Why it was proposed, as written by whoever proposed it. */
  reason: string;
}

export async function getProposedRelationshipsForTree(
  db: Database,
): Promise<ProposedRelationshipForCanvas[]> {
  const rows = await db.all<{
    factsheet_id: string;
    person1_id: string;
    person2_id: string;
    fact_type: 'parent_name' | 'spouse_name' | 'sibling_name';
    confidence_band: 'high' | 'medium' | 'low' | 'unknown';
    notes: string | null;
  }>(sql`
    SELECT rf.factsheet_id   AS factsheet_id,
           rf.person_id      AS person1_id,
           rf.fact_value     AS person2_id,
           rf.fact_type      AS fact_type,
           rf.confidence     AS confidence_band,
           fs.notes          AS notes
    FROM research_facts rf
    JOIN factsheets fs ON fs.id = rf.factsheet_id
    JOIN persons p1 ON p1.id = rf.person_id
    JOIN persons p2 ON p2.id = rf.fact_value
    WHERE fs.status = 'draft'
      AND fs.entity_type = 'family_unit'
      AND rf.extraction_method = 'ai_extracted'
      AND rf.fact_type IN (${RELATIVE_FACT_TYPES_SQL})
      AND p1.deleted_at IS NULL AND p1.ruled_out_at IS NULL
      AND p2.deleted_at IS NULL AND p2.ruled_out_at IS NULL
    ORDER BY fs.created_at, fs.id
  `);

  return rows.map((r) => ({
    id: r.factsheet_id,
    person1Id: r.person1_id,
    person2Id: r.person2_id,
    relationshipType: factTypeToRelationship(r.fact_type),
    sourceType: 'ai_suggestion' as const,
    confidence: confidenceBandToNumeric(r.confidence_band),
    reason: proposalEvidence(r.notes),
  }));
}

// Helpers — kept local to where they're used. The factType → relationship
// mapping is the inverse of relationshipToFactType() in @ancstra/db/vocab,
// with one nuance: 'spouse_name' maps to 'partner' (not 'spouse') because
// that's the AI tool's input enum's default (spec §3.1 — 3-value enum; users
// upgrade to 'spouse' during factsheet review).
function factTypeToRelationship(
  factType: 'parent_name' | 'spouse_name' | 'sibling_name',
): 'parent_child' | 'partner' | 'sibling' {
  if (factType === 'parent_name') return 'parent_child';
  if (factType === 'sibling_name') return 'sibling';
  return 'partner';
}

// Inverse of bandConfidence() in packages/db/src/vocab.ts: midpoint of each
// band. Preserves enough signal for the canvas overlay's visual treatment
// (currently uniform amber for all proposals — see proposed-edge.tsx).
function confidenceBandToNumeric(
  band: 'high' | 'medium' | 'low' | 'unknown',
): number | null {
  if (band === 'high') return 0.925;
  if (band === 'medium') return 0.70;
  if (band === 'low') return 0.375;
  return null;
}
