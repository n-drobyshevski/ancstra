import { sql, eq } from 'drizzle-orm';
import { researchFacts } from '@ancstra/db';
import type { Database } from '@ancstra/db';
import { analyzeFacts, type RuleFact } from './conflict-rules';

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
    SELECT id, fact_type AS factType, fact_value AS factValue, confidence,
           research_item_id AS researchItemId, accepted
    FROM research_facts
    WHERE person_id = ${personId}
    ORDER BY id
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
 * Resolve a conflict by setting the winner's confidence to 'high'
 * and the loser to 'low' + contested=true.
 *
 * Bundle A 2026-05-23: `'disputed'` collapsed a state into a confidence
 * level; the replacement is the orthogonal `contested` boolean alongside
 * a 'low' confidence. See spec §3.2.
 */
export async function resolveConflict(db: Database, winnerFactId: string, loserFactId: string): Promise<void> {
  await db.update(researchFacts)
    .set({ confidence: 'high', contested: false, updatedAt: new Date().toISOString() })
    .where(eq(researchFacts.id, winnerFactId))
    .run();

  await db.update(researchFacts)
    .set({ confidence: 'low', contested: true, updatedAt: new Date().toISOString() })
    .where(eq(researchFacts.id, loserFactId))
    .run();
}
