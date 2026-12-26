import { sql, inArray } from 'drizzle-orm';
import { researchFacts } from '@ancstra/db';
import type { Database } from '@ancstra/db';
import { analyzeFacts, type RuleFact } from './conflict-rules';
import { IS_PERSON_FACT } from './person-facts';
import { resolveFactsheetConflict } from '../factsheets/validation';

export interface ConflictPair {
  factType: string;
  valueA: string;
  valueB: string;
  confidenceA: string;
  confidenceB: string;
  factAId: string;
  factBId: string;
}

export { MULTI_VALUED_TYPES } from './conflict-rules';

interface PersonFactRow extends RuleFact {
  confidence: string;
}

/**
 * Detect conflicting facts for a person, by the shared rules in
 * conflict-rules.ts (precision-tolerant dates, place prefixes, two parents,
 * several marriages). Returns the conflicting pairs; `analyzePersonFacts`
 * also returns the compatible ones.
 */
export async function detectConflicts(db: Database, personId: string): Promise<ConflictPair[]> {
  return (await analyzePersonFacts(db, personId)).conflicts;
}

export async function analyzePersonFacts(
  db: Database,
  personId: string,
): Promise<{ conflicts: ConflictPair[]; compatible: ConflictPair[] }> {
  const rows = await db.all<PersonFactRow & { accepted: number | null }>(sql`
    SELECT f.id, f.fact_type AS factType, f.fact_value AS factValue, f.confidence,
           f.research_item_id AS researchItemId, f.accepted
    FROM research_facts f
    WHERE f.person_id = ${personId} AND ${IS_PERSON_FACT}
    ORDER BY f.id
  `);
  const facts = rows.map((r) => ({ ...r, accepted: r.accepted === null ? null : r.accepted === 1 }));
  const { conflicts, compatible } = analyzeFacts(facts);
  const toPair = (factType: string, [a, b]: [PersonFactRow, PersonFactRow]): ConflictPair => ({
    factType,
    valueA: a.factValue,
    valueB: b.factValue,
    confidenceA: a.confidence,
    confidenceB: b.confidence,
    factAId: a.id,
    factBId: b.id,
  });
  return {
    conflicts: conflicts.flatMap((c) => c.conflictingPairs.map((p) => toPair(c.factType, p))),
    compatible: compatible.map((c) => toPair(c.factType, c.facts)),
  };
}

/**
 * Settle a disagreement between facts about a person: one value is right, the
 * others are not. Facts of different people or kinds are refused.
 */
export async function acceptPersonFact(db: Database, acceptedId: string, rejectedIds: string[]): Promise<{ personId: string }> {
  const ids = [acceptedId, ...rejectedIds];
  const rows = await db.select({ id: researchFacts.id, personId: researchFacts.personId, factType: researchFacts.factType })
    .from(researchFacts).where(inArray(researchFacts.id, ids)).all();
  const [first] = rows;
  if (rows.length !== new Set(ids).size || !first?.personId || rejectedIds.length === 0
    || rows.some((r) => r.personId !== first.personId || r.factType !== first.factType)) {
    throw new FactsDoNotMatchError();
  }
  await resolveFactsheetConflict(db, acceptedId, rejectedIds);
  return { personId: first.personId };
}

export class FactsDoNotMatchError extends Error {
  constructor() {
    super('The facts must exist and be of one kind about one person');
    this.name = 'FactsDoNotMatchError';
  }
}
