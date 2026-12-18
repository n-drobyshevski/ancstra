import { sql } from 'drizzle-orm';
import { RELATIVE_FACT_TYPES } from '@ancstra/db/vocab';

/** `'parent_name', 'spouse_name', ...` as bound parameters, for an SQL IN (...) list. */
export const RELATIVE_FACT_TYPES_SQL = sql.join(
  RELATIVE_FACT_TYPES.map((t) => sql`${t}`),
  sql`, `,
);
