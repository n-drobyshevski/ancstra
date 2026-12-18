import 'server-only';
import { and, eq, inArray } from 'drizzle-orm';
import { redactActivityForViewer } from '@ancstra/auth';
import type { Role } from '@ancstra/auth/types';
import { persons } from '@ancstra/db/family-schema';
import { getFamilyDb } from '@/lib/db';
import { getActivityVisibility } from '@/lib/activity-visibility';

type Redactable = {
  entityId: string | null;
  summary: string;
  metadata: Record<string, unknown> | null;
};

/**
 * Apply the role's living-person redaction to feed rows. Every server path
 * that hands activity rows to a client (the /activity API, the /activity
 * page's first render, the dashboard widgets) must go through this: the
 * cached feed loaders are role-agnostic, so they return unredacted rows.
 *
 * Run it AFTER `filterEntriesByVisibility` (see `ActivityVisibility`).
 */
export async function redactActivityForRole<T extends Redactable>(
  items: T[],
  role: Role,
  dbFilename: string,
): Promise<T[]> {
  if (!getActivityVisibility(role).redactLivingPersons) return items;

  const entityIds = [
    ...new Set(items.map((i) => i.entityId).filter((id): id is string => Boolean(id))),
  ];
  if (entityIds.length === 0) return items;

  const familyDb = await getFamilyDb(dbFilename);
  const livingRows = await familyDb
    .select({ id: persons.id })
    .from(persons)
    .where(and(inArray(persons.id, entityIds), eq(persons.isLiving, true)))
    .all();

  return redactActivityForViewer(items, new Set(livingRows.map((r) => r.id)));
}
