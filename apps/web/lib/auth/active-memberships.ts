import { and, eq, isNull } from 'drizzle-orm';
import { centralSchema, type CentralDatabase } from '@ancstra/db';

export interface ActiveMembership {
  familyId: string;
  familyName: string;
  role: string;
  dbFilename: string;
}

/**
 * A user's active memberships, read straight from the central DB.
 *
 * Used where the JWT cannot be trusted to be current: the proxy's stale-JWT
 * recovery path, and the MCP endpoint, which has no JWT at all and must see
 * a revoked membership or a role change on the very next call.
 */
export async function fetchActiveMemberships(
  db: CentralDatabase,
  userId: string,
): Promise<ActiveMembership[]> {
  return await db
    .select({
      familyId: centralSchema.familyMembers.familyId,
      familyName: centralSchema.familyRegistry.name,
      role: centralSchema.familyMembers.role,
      dbFilename: centralSchema.familyRegistry.dbFilename,
    })
    .from(centralSchema.familyMembers)
    .innerJoin(
      centralSchema.familyRegistry,
      eq(centralSchema.familyMembers.familyId, centralSchema.familyRegistry.id),
    )
    .where(
      and(
        eq(centralSchema.familyMembers.userId, userId),
        eq(centralSchema.familyMembers.isActive, 1),
        // Soft-deleted families must never resurface in fresh memberships.
        isNull(centralSchema.familyRegistry.deletedAt),
      ),
    )
    .all();
}
