import { eq } from 'drizzle-orm';
import { researchFacts } from '@ancstra/db';
import type { Database } from '@ancstra/db';
import { logReverseEvent } from '../audit/log-reverse-event';

export type FactDisputeCode = 'not-found' | 'already-contested' | 'confidence-unknown';

export class FactDisputeError extends Error {
  constructor(public code: FactDisputeCode, message: string) {
    super(message);
    this.name = 'FactDisputeError';
  }
}

/** Why a fact cannot be marked disputed right now, or null when it can. */
export function disputeBlocker(fact: { contested: boolean; confidence: string }): FactDisputeCode | null {
  if (fact.contested) return 'already-contested';
  if (fact.confidence === 'unknown') return 'confidence-unknown';
  return null;
}

const DISPUTE_MESSAGES: Record<FactDisputeCode, string> = {
  'not-found': 'Fact not found.',
  'already-contested': 'Fact is already disputed.',
  'confidence-unknown': 'Cannot dispute a fact with unknown confidence (already low signal).',
};

export function disputeMessage(code: FactDisputeCode): string {
  return DISPUTE_MESSAGES[code];
}

/**
 * Mark a research fact disputed (`contested = 1`) and log a `gedcom_disputed`
 * event with the reason. Shared by the dispute route and the MCP
 * `update_facts` tool. Opens no transaction: call it inside one so the flag
 * and its event commit together.
 */
export async function disputeFact(
  db: Database,
  input: { factId: string; reason: string; actorId: string; threadId?: string | null },
): Promise<{ factsheetId: string | null }> {
  const fact = await db
    .select({
      contested: researchFacts.contested,
      confidence: researchFacts.confidence,
      factsheetId: researchFacts.factsheetId,
      personId: researchFacts.personId,
    })
    .from(researchFacts)
    .where(eq(researchFacts.id, input.factId))
    .get();
  if (!fact) throw new FactDisputeError('not-found', DISPUTE_MESSAGES['not-found']);
  const blocker = disputeBlocker(fact);
  if (blocker) throw new FactDisputeError(blocker, DISPUTE_MESSAGES[blocker]);

  await db
    .update(researchFacts)
    .set({ contested: true, updatedAt: new Date().toISOString() })
    .where(eq(researchFacts.id, input.factId))
    .run();
  await logReverseEvent({
    db,
    eventType: 'gedcom_disputed',
    reason: input.reason,
    actorId: input.actorId,
    threadId: input.threadId ?? null,
    researchFactId: input.factId,
    factsheetId: fact.factsheetId,
    personId: fact.personId,
    payload: { target: 'research_facts', rowId: input.factId },
  });
  return { factsheetId: fact.factsheetId };
}
