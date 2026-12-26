import { sql } from 'drizzle-orm';
import { PROPOSAL_FACTSHEET_IDS } from '../factsheets/relationship-proposals';

/**
 * Condition on `f` (research_facts): says something about the person it is
 * attached to. A proposal's fact holds the other person's id, and a dismissed
 * factsheet's facts were set aside with it.
 */
export const IS_PERSON_FACT = sql`(
  f.factsheet_id IS NULL OR f.factsheet_id NOT IN (
    SELECT id FROM factsheets WHERE status = 'dismissed'
    UNION ${PROPOSAL_FACTSHEET_IDS}
  )
)`;
