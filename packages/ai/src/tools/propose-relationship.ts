import { tool } from 'ai';
import { z } from 'zod/v3';
import { sql } from 'drizzle-orm';
import { factsheets, researchFacts, bandConfidence, relationshipToFactType } from '@ancstra/db';
import type { Database } from '@ancstra/db';
import { addEvent } from '@ancstra/research';
import { nameOrId } from '@ancstra/shared';

interface FactsheetResult {
  factsheetId: string;
  status: 'draft';
  message: string;
}

async function loadPerson(db: Database, id: string) {
  const rows = await db.all<{ id: string; given_name: string | null; surname: string | null; is_living: number; ruled_out_at: string | null }>(sql`
    SELECT p.id, pn.given_name, pn.surname, p.is_living, p.ruled_out_at
    FROM persons p
    LEFT JOIN person_names pn ON pn.person_id = p.id AND pn.is_primary = 1
    WHERE p.id = ${id} AND p.deleted_at IS NULL
  `);
  const row = rows[0];
  return row ? { id: row.id, givenName: row.given_name, surname: row.surname, isLiving: Boolean(row.is_living), notOurs: Boolean(row.ruled_out_at) } : null;
}

/**
 * Bundle A 2026-05-23 — was: INSERT into proposed_relationships.
 * Now: materialise a draft factsheet (entityType='family_unit') with one
 * research_fact carrying the relationship assertion. The user reviews this
 * factsheet in the standard factsheet UI; on promotion it becomes a
 * families/children row.
 *
 * See: docs/superpowers/specs/2026-05-23-research-flow-unification-bundle-a-design.md §2.2
 */
export async function executeProposeRelationship(
  db: Database,
  params: {
    person1Id: string;
    person2Id: string;
    relationshipType: 'parent_child' | 'partner' | 'sibling';
    evidence: string;
    confidence: number;
    sourceRecordId?: string;
    threadId?: string | null;
    actorId?: string;
  },
): Promise<FactsheetResult> {
  const { person1Id, person2Id, relationshipType, evidence, confidence, sourceRecordId } = params;
  const actorId = params.actorId ?? 'ai';

  const [p1, p2] = await Promise.all([loadPerson(db, person1Id), loadPerson(db, person2Id)]);
  if (!p1) return { factsheetId: '', status: 'draft', message: `Person ${person1Id} not found` };
  if (!p2) return { factsheetId: '', status: 'draft', message: `Person ${person2Id} not found` };
  const out = [p1, p2].find((p) => p.notOurs);
  if (out) return { factsheetId: '', status: 'draft', message: `The user marked person ${out.id} as not ours: they belong to another family. Do not propose them again.` };

  // Titles and thread reasons are stored and read back through list_research,
  // get_factsheet and the thread timeline, so a living person appears as an id.
  const name1 = nameOrId(p1);
  const name2 = nameOrId(p2);
  const factType = relationshipToFactType(relationshipType);
  // Bundle A: factValue is person2Id (stable ID-keyed key for duplicate
  // detection across renames). Human-readable rendering happens at the
  // factsheet title/notes level; downstream rendering of this fact joins
  // back to persons via this ID.
  const factValue = person2Id;

  // Duplicate detection — same (person1, factType, factValue) on a draft factsheet.
  const existing = await db.all<{ factsheet_id: string }>(sql`
    SELECT DISTINCT factsheet_id FROM research_facts
    WHERE person_id = ${person1Id}
      AND fact_type = ${factType}
      AND fact_value = ${factValue}
      AND factsheet_id IN (SELECT id FROM factsheets WHERE status = 'draft')
  `);
  if (existing.length > 0 && existing[0].factsheet_id) {
    return {
      factsheetId: existing[0].factsheet_id,
      status: 'draft',
      message: 'A draft factsheet for this relationship already exists',
    };
  }

  // An answer the user already gave: asking again would undo their decision.
  const [declined] = await db.all<{ factsheet_id: string }>(sql`
    SELECT f.factsheet_id FROM research_facts f JOIN factsheets fs ON fs.id = f.factsheet_id
    WHERE fs.status = 'dismissed' AND fs.entity_type = 'family_unit' AND f.fact_type = ${factType}
      AND ((f.person_id = ${person1Id} AND f.fact_value = ${factValue})
        ${relationshipType === 'parent_child' ? sql`` : sql`OR (f.person_id = ${person2Id} AND f.fact_value = ${person1Id})`})
    LIMIT 1
  `);
  if (declined) {
    return {
      factsheetId: '',
      status: 'draft',
      message: `This relationship was already declined (factsheet ${declined.factsheet_id}). With new evidence, tell the user what it is: they can reopen that proposal in the app.`,
    };
  }

  const now = new Date().toISOString();
  const fsId = crypto.randomUUID();
  const factId = crypto.randomUUID();

  await db.insert(factsheets).values({
    id: fsId,
    title: `${name1} <-> ${name2}: ${relationshipType}`,
    entityType: 'family_unit',
    status: 'draft',
    notes: sourceRecordId ? `${evidence} (source: ${sourceRecordId})` : evidence,
    createdBy: actorId,
    createdAt: now,
    updatedAt: now,
    createdThreadId: params.threadId ?? null,
  }).run();

  const provenance: 'derived' | 'user_inference' = sourceRecordId ? 'derived' : 'user_inference';

  await db.insert(researchFacts).values({
    id: factId,
    personId: person1Id,
    factType,
    factValue,
    researchItemId: sourceRecordId ?? null,
    factsheetId: fsId,
    confidence: bandConfidence(confidence),
    contested: false,
    provenance,
    extractionMethod: 'ai_extracted',
    createdAt: now,
    updatedAt: now,
  }).run();

  if (params.threadId) {
    try {
      await addEvent(db, {
        threadId: params.threadId,
        eventType: 'factsheet_created',
        actorId,
        factsheetId: fsId,
        personId: person1Id,
        reason: `AI proposed ${relationshipType} between ${name1} and ${name2}: ${evidence}`,
        payload: { factsheetId: fsId, person2Id, confidence: bandConfidence(confidence), sourceRecordId: sourceRecordId ?? null },
      });
    } catch (err) {
      console.warn('[propose-relationship] thread event emission failed:', err);
    }
  }

  return {
    factsheetId: fsId,
    status: 'draft',
    message: `Draft factsheet created. Review it to confirm the ${relationshipType} connection.`,
  };
}

/**
 * Create the proposeRelationship tool bound to a database instance.
 *
 * @param db - Family database instance.
 * @param opts.threadId - Optional active research thread id. When set, a
 *   `factsheet_created` event is emitted after each successful proposal so
 *   the timeline reflects the AI's activity. Emission failure never blocks the
 *   factsheet creation.
 * @param opts.actorId - Actor id recorded on the event (default: 'ai').
 */
export function createProposeRelationshipTool(
  db: Database,
  opts?: { threadId?: string | null; actorId?: string },
) {
  return tool({
    description:
      'Propose a relationship between two people based on discovered evidence. Creates a draft factsheet that the user reviews — does NOT directly modify the family tree.',
    inputSchema: z.object({
      person1Id: z.string().describe('First person ID (parent for parent-child)'),
      person2Id: z.string().describe('Second person ID (child for parent-child)'),
      relationshipType: z.enum(['parent_child', 'partner', 'sibling'])
        .describe('Type of relationship discovered'),
      evidence: z.string().describe('Summary of evidence supporting this relationship'),
      confidence: z.number().min(0).max(1).describe('Confidence level 0-1'),
      sourceRecordId: z.string().optional().describe('ID of the source record (research_item id) that supports this'),
    }),
    execute: async (params) =>
      executeProposeRelationship(db, {
        ...params,
        threadId: opts?.threadId,
        actorId: opts?.actorId,
      }),
  });
}
