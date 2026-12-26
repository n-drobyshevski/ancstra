import { and, inArray } from 'drizzle-orm';
import { factsheets } from '@ancstra/db';
import type { Database } from '@ancstra/db';

/** Dismiss the open (draft or ready) factsheets among `ids` and return their ids. */
export async function batchDismissFactsheets(db: Database, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  // One that became a person stays promoted: dismissing it would cut the person's link to the evidence.
  const rows = await db.update(factsheets)
    .set({ status: 'dismissed', updatedAt: new Date().toISOString() })
    .where(and(inArray(factsheets.id, ids), inArray(factsheets.status, ['draft', 'ready'])))
    .returning({ id: factsheets.id })
    .all();
  return rows.map((r) => r.id);
}
