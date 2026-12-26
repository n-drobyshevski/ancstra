import { eq } from 'drizzle-orm';
import {
  centralSchema,
  children,
  createdItems,
  events,
  families,
  markNewWithoutConfirmedLink,
  personNames,
  persons,
  rebuildAllSummaries,
  rebuildClosureTable,
  recordItems,
  startBatch,
  type CentralDatabase,
  type FamilyDatabase,
} from '@ancstra/db';
import type { GedcomImportData } from './types';

/** Rows per INSERT statement; the same chunk the import has always used. */
const CHUNK = 500;

export type PrivacyLevel = 'public' | 'private' | 'restricted';

export interface GedcomImportCounts {
  persons: number;
  families: number;
  events: number;
  /** How many of the people were marked as unconfirmed (see `markUnlinked`). */
  unconfirmed: number;
}

export interface WriteGedcomOptions {
  userId: string;
  /** The family's default privacy level for imported people. */
  privacyLevel: PrivacyLevel;
  /** MCP token that made the import; null for the UI. */
  tokenId?: string | null;
  /**
   * Mark the imported people as unconfirmed when the tree already has others:
   * a file brings no link to them. For the connector; in the app a person is
   * looking at what they add.
   */
  markUnlinked?: boolean;
}

/**
 * Imported persons inherit the family's configured default privacy level
 * (falls back to 'private', the historical schema default).
 */
export async function loadImportPrivacyLevel(centralDb: CentralDatabase, familyId: string): Promise<PrivacyLevel> {
  const family = await centralDb
    .select({ defaultPrivacyLevel: centralSchema.familyRegistry.defaultPrivacyLevel })
    .from(centralSchema.familyRegistry)
    .where(eq(centralSchema.familyRegistry.id, familyId))
    .get();
  return family?.defaultPrivacyLevel ?? 'private';
}

/**
 * The write path of a GEDCOM import, shared by the tRPC router and the MCP
 * `import_gedcom` tool. Run it inside one transaction (`withFamilyTransaction`)
 * and pass that transaction as `tx`: the rows and the change batch that
 * records them commit or roll back together.
 *
 * GEDCOM imports are auto-trusted (`validation_status = 'confirmed'`).
 * Every row written is recorded in a `gedcom_import` change batch.
 */
export async function writeGedcomImport(
  tx: FamilyDatabase,
  data: GedcomImportData,
  opts: WriteGedcomOptions,
): Promise<{ batchId: string; counts: GedcomImportCounts }> {
  const now = new Date().toISOString();
  const batch = await startBatch(tx, {
    kind: 'gedcom_import',
    createdBy: opts.userId,
    tokenId: opts.tokenId ?? null,
    createdAt: now,
    summary: `GEDCOM import: ${data.persons.length} people, ${data.families.length} families`,
  });

  // 1. Persons
  const personRows = data.persons.map((p) => ({
    id: p.id,
    sex: p.sex,
    // From the file alone; rebuildAfterImport works it out with the rest of the tree.
    isLiving: p.isLiving,
    livingSource: p.livingSource,
    privacyLevel: opts.privacyLevel,
    notes: p.notes,
    createdBy: opts.userId,
    createdAt: now,
    updatedAt: now,
  }));
  for (let i = 0; i < personRows.length; i += CHUNK) {
    await tx.insert(persons).values(personRows.slice(i, i + CHUNK)).run();
  }

  // 2. Person names
  const nameRows = data.names.map((n) => ({
    id: n.id,
    personId: n.personId,
    givenName: n.givenName,
    surname: n.surname,
    suffix: n.suffix,
    prefix: n.prefix,
    nameType: n.nameType as 'birth',
    isPrimary: n.isPrimary,
    createdAt: now,
  }));
  for (let i = 0; i < nameRows.length; i += CHUNK) {
    await tx.insert(personNames).values(nameRows.slice(i, i + CHUNK)).run();
  }

  // 3. Families
  const familyRows = data.families.map((f) => ({
    id: f.id,
    partner1Id: f.partner1Id,
    partner2Id: f.partner2Id,
    validationStatus: 'confirmed' as const,
    createdAt: now,
    updatedAt: now,
  }));
  for (let i = 0; i < familyRows.length; i += CHUNK) {
    await tx.insert(families).values(familyRows.slice(i, i + CHUNK)).run();
  }

  // 4. Children
  const childRows = data.childLinks.map((cl) => ({
    id: crypto.randomUUID(),
    familyId: cl.familyId,
    personId: cl.personId,
    validationStatus: 'confirmed' as const,
    createdAt: now,
  }));
  for (let i = 0; i < childRows.length; i += CHUNK) {
    await tx.insert(children).values(childRows.slice(i, i + CHUNK)).run();
  }

  // 5. Events
  const eventRows = data.events.map((e) => ({
    id: e.id,
    eventType: e.eventType,
    dateOriginal: e.dateOriginal,
    dateSort: e.dateSort,
    dateModifier: e.dateModifier as 'exact' | 'about' | 'estimated' | 'before' | 'after' | 'between' | 'calculated' | 'interpreted' | null,
    dateEndSort: e.dateEndSort,
    placeText: e.placeText,
    personId: e.personId,
    familyId: e.familyId,
    createdAt: now,
    updatedAt: now,
  }));
  for (let i = 0; i < eventRows.length; i += CHUNK) {
    await tx.insert(events).values(eventRows.slice(i, i + CHUNK)).run();
  }

  // 6. The change batch: one item per row written.
  await recordItems(tx, batch.id, [
    ...createdItems('persons', personRows.map((r) => r.id)),
    ...createdItems('person_names', nameRows.map((r) => r.id)),
    ...createdItems('families', familyRows.map((r) => r.id)),
    ...createdItems('children', childRows.map((r) => r.id)),
    ...createdItems('events', eventRows.map((r) => r.id)),
  ]);

  const unconfirmed = opts.markUnlinked ? await markNewWithoutConfirmedLink(tx, personRows.map((r) => r.id)) : [];

  return {
    batchId: batch.id,
    counts: {
      persons: personRows.length, families: familyRows.length, events: eventRows.length, unconfirmed: unconfirmed.length,
    },
  };
}

/**
 * The import fills neither person_summary nor the ancestor closure table;
 * rebuild both (same as POST /api/tree/rebuild). A failure here must not turn
 * a committed import into an error: returns false instead.
 */
export async function rebuildAfterImport(db: FamilyDatabase, label = 'gedcom/commitImport'): Promise<boolean> {
  try {
    await rebuildClosureTable(db);
    await rebuildAllSummaries(db);
    return true;
  } catch (error) {
    console.error(`[${label}] rebuild error:`, error);
    return false;
  }
}
