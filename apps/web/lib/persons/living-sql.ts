import { sql, type SQL } from 'drizzle-orm';

type Status = 'living' | 'deceased' | 'unknown';

/** Why the person of a `person_summary ps` row counts as living; the table itself only has the result. */
export const livingSourceSql = sql`(SELECT p.living_source FROM persons p WHERE p.id = ps.person_id)`;

const IS: Record<Status, SQL> = {
  deceased: sql`ps.is_living = 0`,
  living: sql`(ps.is_living = 1 AND ${livingSourceSql} IS NOT 'none')`,
  unknown: sql`(ps.is_living = 1 AND ${livingSourceSql} IS 'none')`,
};

/** Rows of `person_summary ps` with one of these statuses; null when that is everyone. */
export function livingWhere(statuses: ReadonlyArray<Status>): SQL | null {
  if (statuses.length === 0 || statuses.length >= 3) return null;
  return sql`(${sql.join(statuses.map((s) => IS[s]), sql` OR `)})`;
}
