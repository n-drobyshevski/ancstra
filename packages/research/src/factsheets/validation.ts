import { sql } from 'drizzle-orm';
import type { Database } from '@ancstra/db';
import { analyzeFacts, isUnresolved, type FactFinding, type RuleFact } from '../facts/conflict-rules';
import { isRelationshipProposal } from './relationship-proposals';

export interface FactsheetConflict {
  factType: string;
  facts: Array<{
    id: string;
    factValue: string;
    confidence: string;
    accepted: boolean | null;
    researchItemId: string | null;
  }>;
}

export interface PromotabilityResult {
  promotable: boolean;
  blockers: string[];
  conflicts: FactsheetConflict[];
  /** Pairs of facts that differ only in precision or looseness; they do not block promotion. */
  compatible: CompatibleFactPair[];
}

interface FactsheetFactRow extends RuleFact {
  confidence: string;
}

export interface CompatibleFactPair {
  factType: string;
  facts: [FactsheetFactRow, FactsheetFactRow];
}

export interface FactsheetAnalysis {
  conflicts: FactsheetConflict[];
  /** Facts that differ only in precision or looseness ("1903" and "abt 1903"). Shown, never blocking. */
  compatible: CompatibleFactPair[];
}

const toConflict = (finding: FactFinding<FactsheetFactRow>): FactsheetConflict => ({
  factType: finding.factType,
  facts: finding.facts.map((f) => ({
    id: f.id,
    factValue: f.factValue,
    confidence: f.confidence,
    accepted: f.accepted ?? null,
    researchItemId: f.researchItemId,
  })),
});

/** The factsheet's facts as the shared conflict rules read them. */
export async function loadFactsheetFacts(db: Database, factsheetIds: string[]) {
  if (factsheetIds.length === 0) return new Map<string, FactsheetFactRow[]>();
  const rows = await db.all<FactsheetFactRow & { factsheetId: string; accepted: number | null }>(sql`
    SELECT id, factsheet_id AS factsheetId, fact_type AS factType, fact_value AS factValue,
           confidence, accepted, research_item_id AS researchItemId
    FROM research_facts
    WHERE factsheet_id IN (${sql.join(factsheetIds.map((id) => sql`${id}`), sql`, `)})
    ORDER BY fact_type, fact_value
  `);
  const byFactsheet = new Map<string, FactsheetFactRow[]>();
  for (const { factsheetId, ...row } of rows) {
    const list = byFactsheet.get(factsheetId) ?? [];
    list.push({ ...row, accepted: row.accepted === null ? null : row.accepted === 1 });
    byFactsheet.set(factsheetId, list);
  }
  return byFactsheet;
}

/** Conflicts of a factsheet's facts that still need a decision, per the shared rules. */
export function unresolvedConflictsOf(facts: FactsheetFactRow[]): FactsheetConflict[] {
  return analyzeFacts(facts).conflicts.filter(isUnresolved).map(toConflict);
}

/**
 * Conflicts and compatible pairs within a factsheet, by the shared rules in
 * facts/conflict-rules.ts.
 */
export async function analyzeFactsheet(db: Database, factsheetId: string): Promise<FactsheetAnalysis> {
  const facts = (await loadFactsheetFacts(db, [factsheetId])).get(factsheetId) ?? [];
  const { conflicts, compatible } = analyzeFacts(facts);
  return { conflicts: conflicts.map(toConflict), compatible };
}

/** Detect real conflicts within a factsheet. Compatible values are not conflicts. */
export async function detectFactsheetConflicts(
  db: Database,
  factsheetId: string,
): Promise<FactsheetConflict[]> {
  return (await analyzeFactsheet(db, factsheetId)).conflicts;
}

/**
 * Resolve a conflict by accepting one fact and rejecting others.
 */
export async function resolveFactsheetConflict(
  db: Database,
  acceptedFactId: string,
  rejectedFactIds: string[],
): Promise<void> {
  const now = new Date().toISOString();

  await db.run(sql`
    UPDATE research_facts
    SET accepted = 1, updated_at = ${now}
    WHERE id = ${acceptedFactId}
  `);

  for (const rejectedId of rejectedFactIds) {
    await db.run(sql`
      UPDATE research_facts
      SET accepted = 0, updated_at = ${now}
      WHERE id = ${rejectedId}
    `);
  }
}

/**
 * Check if a factsheet is ready for promotion.
 * All single-valued fact conflicts must be resolved.
 */
export async function isFactsheetPromotable(
  db: Database,
  factsheetId: string,
): Promise<PromotabilityResult> {
  const blockers: string[] = [];

  // Check factsheet exists and is in a promotable state
  const sheets = await db.all<{ status: string }>(sql`
    SELECT status FROM factsheets WHERE id = ${factsheetId}
  `);

  if (!sheets[0]) {
    return { promotable: false, blockers: ['Factsheet not found'], conflicts: [], compatible: [] };
  }

  if (sheets[0].status === 'promoted' || sheets[0].status === 'merged') {
    return { promotable: false, blockers: ['Factsheet already promoted/merged'], conflicts: [], compatible: [] };
  }

  if (sheets[0].status === 'dismissed') {
    return { promotable: false, blockers: ['Factsheet is dismissed'], conflicts: [], compatible: [] };
  }

  if (await isRelationshipProposal(db, factsheetId)) {
    // Promoting it would add an unnamed person instead of the relationship.
    return {
      promotable: false,
      blockers: ['Factsheet proposes a relationship between two people already in the tree; accept or decline it in the Inbox'],
      conflicts: [],
      compatible: [],
    };
  }

  // Check for unresolved conflicts
  const { conflicts, compatible } = await analyzeFactsheet(db, factsheetId);
  const unresolvedConflicts = conflicts.filter(c =>
    c.facts.some(f => f.accepted === null)
  );

  if (unresolvedConflicts.length > 0) {
    for (const conflict of unresolvedConflicts) {
      blockers.push(`Unresolved conflict for ${conflict.factType}: ${conflict.facts.map(f => f.factValue).join(' vs ')}`);
    }
  }

  // Check factsheet has at least one fact
  const factCount = await db.all<{ count: number }>(sql`
    SELECT COUNT(*) as count FROM research_facts WHERE factsheet_id = ${factsheetId}
  `);

  if (factCount[0]?.count === 0) {
    blockers.push('Factsheet has no facts');
  }

  return {
    promotable: blockers.length === 0,
    blockers,
    conflicts,
    compatible,
  };
}
