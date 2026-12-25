import { eq, asc, sql } from 'drizzle-orm';
import { researchFacts, withFamilyTransaction } from '@ancstra/db';
import type { Database, FamilyDatabase, Confidence, FactType, Provenance } from '@ancstra/db';

export interface CreateFactInput {
  personId?: string | null;
  factType: FactType;
  factValue: string;
  factDateSort?: number;
  researchItemId?: string;
  factsheetId?: string;
  sourceCitationId?: string;
  /** Verbatim words of the cited item that support the fact. */
  quote?: string;
  confidence?: Confidence;
  contested?: boolean;
  /**
   * Bundle A F6: provenance is REQUIRED at the API boundary.
   * - 'cited'          → requires sourceCitationId
   * - 'derived'        → requires researchItemId OR sourceCitationId
   * - 'user_inference' → no source required
   */
  provenance: Provenance;
  extractionMethod?: 'manual' | 'ai_extracted' | 'ocr_extracted';
}

export interface UpdateFactInput {
  factValue?: string;
  confidence?: Confidence;
  contested?: boolean;
}

/**
 * Validate provenance + source consistency.
 * Throws on:
 *   - missing provenance
 *   - provenance='cited' without sourceCitationId
 *   - provenance='derived' without researchItemId OR sourceCitationId
 */
function validateProvenance(input: CreateFactInput, label = 'createFact'): void {
  if (!input.provenance) {
    throw new Error(`${label}: provenance is required (cited | derived | user_inference)`);
  }
  if (input.provenance === 'cited' && !input.sourceCitationId) {
    throw new Error(`${label}: provenance="cited" requires sourceCitationId`);
  }
  if (
    input.provenance === 'derived' &&
    !input.researchItemId &&
    !input.sourceCitationId
  ) {
    throw new Error(
      `${label}: provenance="derived" requires researchItemId or sourceCitationId`,
    );
  }
}

export async function createFact(db: Database, input: CreateFactInput) {
  validateProvenance(input, 'createFact');

  const now = new Date().toISOString();
  const id = crypto.randomUUID();

  await db.insert(researchFacts)
    .values({
      id,
      personId: input.personId ?? null,
      factType: input.factType,
      factValue: input.factValue,
      factDateSort: input.factDateSort ?? null,
      researchItemId: input.researchItemId ?? null,
      factsheetId: input.factsheetId ?? null,
      sourceCitationId: input.sourceCitationId ?? null,
      quote: input.quote ?? null,
      confidence: input.confidence ?? 'medium',
      contested: input.contested ?? false,
      provenance: input.provenance,
      extractionMethod: input.extractionMethod ?? 'manual',
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const facts = await db
    .select()
    .from(researchFacts)
    .where(eq(researchFacts.id, id))
    .all();

  return facts[0];
}

export async function getFactsByPerson(db: Database, personId: string) {
  return await db
    .select()
    .from(researchFacts)
    .where(eq(researchFacts.personId, personId))
    .orderBy(asc(researchFacts.factDateSort))
    .all();
}

export async function getFactsByResearchItem(db: Database, researchItemId: string) {
  return await db
    .select()
    .from(researchFacts)
    .where(eq(researchFacts.researchItemId, researchItemId))
    .orderBy(asc(researchFacts.factDateSort))
    .all();
}

export async function getFactsByFactsheet(db: Database, factsheetId: string) {
  return await db
    .select()
    .from(researchFacts)
    .where(eq(researchFacts.factsheetId, factsheetId))
    .orderBy(asc(researchFacts.factDateSort))
    .all();
}

/**
 * Insert the rows of a batch with the given handle and return them in input
 * order. Does not open a transaction: call it from inside one (see
 * `batchCreateFacts`) when the caller already holds a transaction handle.
 */
export async function insertFactBatch(db: Database, inputs: CreateFactInput[]) {
  if (inputs.length === 0) return [];

  const now = new Date().toISOString();
  const rows = inputs.map((input) => ({
    id: crypto.randomUUID(),
    personId: input.personId ?? null,
    factType: input.factType,
    factValue: input.factValue,
    factDateSort: input.factDateSort ?? null,
    researchItemId: input.researchItemId ?? null,
    factsheetId: input.factsheetId ?? null,
    sourceCitationId: input.sourceCitationId ?? null,
    quote: input.quote ?? null,
    confidence: input.confidence ?? 'medium',
    contested: input.contested ?? false,
    provenance: input.provenance,
    extractionMethod: input.extractionMethod ?? 'manual',
    createdAt: now,
    updatedAt: now,
  }));

  for (const row of rows) {
    await db.insert(researchFacts).values(row).run();
  }

  const stored = await db
    .select()
    .from(researchFacts)
    .where(sql`${researchFacts.id} IN (${sql.join(rows.map((r) => sql`${r.id}`), sql`, `)})`)
    .all();
  // The IN (...) select has no defined order; return rows in input order.
  const byId = new Map(stored.map((r) => [r.id, r]));
  return rows.map((r) => byId.get(r.id)!);
}

/**
 * Create several facts atomically: all rows are written, or none. Returns
 * the stored rows in the order of `inputs`.
 *
 * Opens its own transaction; don't call it with a handle that is already in
 * one (use `insertFactBatch` then).
 */
export async function batchCreateFacts(db: Database, inputs: CreateFactInput[]) {
  if (inputs.length === 0) return [];

  // Validate the whole batch up-front so a bad row fails before any write.
  for (let i = 0; i < inputs.length; i++) {
    validateProvenance(inputs[i], `batchCreateFacts[${i}]`);
  }

  return withFamilyTransaction(db as unknown as FamilyDatabase, (tx) =>
    insertFactBatch(tx as unknown as Database, inputs),
  );
}

export async function updateFact(db: Database, factId: string, data: UpdateFactInput) {
  const updates: Record<string, unknown> = {
    updatedAt: new Date().toISOString(),
  };

  if (data.factValue !== undefined) updates.factValue = data.factValue;
  if (data.confidence !== undefined) updates.confidence = data.confidence;
  if (data.contested !== undefined) updates.contested = data.contested;

  await db.update(researchFacts)
    .set(updates)
    .where(eq(researchFacts.id, factId))
    .run();

  const facts = await db
    .select()
    .from(researchFacts)
    .where(eq(researchFacts.id, factId))
    .all();

  return facts[0] ?? null;
}

export async function deleteFact(db: Database, factId: string) {
  await db.delete(researchFacts)
    .where(eq(researchFacts.id, factId))
    .run();
}
