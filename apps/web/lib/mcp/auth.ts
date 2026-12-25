import type { AuthInfo } from '@modelcontextprotocol/server';
import { and, eq, isNull } from 'drizzle-orm';
import {
  centralSchema,
  createFamilyDb,
  ensureFamilySchema,
  type CentralDatabase,
  type FamilyDatabase,
} from '@ancstra/db';
import {
  parseRole,
  requirePermission,
  requireExperimentalFeature,
  type Permission,
  type Role,
} from '@ancstra/auth';
import { fetchActiveMemberships } from '@/lib/auth/active-memberships';
import { hashMcpToken, looksLikeMcpToken, parseMcpScopes, type McpScope } from './tokens';

/** Shown to Claude as the tool error text; keep it one plain sentence. */
export class McpToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'McpToolError';
  }
}

export interface McpCaller {
  userId: string;
  tokenId: string;
  scopes: McpScope[];
}

/** `last_used_at` is written at most this often per token. */
const LAST_USED_WRITE_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Resolve a bearer token to the caller, or `undefined` to make
 * `withMcpAuth` answer 401. Rejects unknown, revoked and expired tokens and
 * tokens of soft-deleted users.
 */
export async function verifyMcpToken(
  db: CentralDatabase,
  bearerToken: string | undefined,
  now = new Date(),
): Promise<AuthInfo | undefined> {
  if (!looksLikeMcpToken(bearerToken)) return undefined;

  const row = await db
    .select({
      id: centralSchema.mcpTokens.id,
      userId: centralSchema.mcpTokens.userId,
      scopes: centralSchema.mcpTokens.scopes,
      expiresAt: centralSchema.mcpTokens.expiresAt,
      lastUsedAt: centralSchema.mcpTokens.lastUsedAt,
      revokedAt: centralSchema.mcpTokens.revokedAt,
      userDeletedAt: centralSchema.users.deletedAt,
    })
    .from(centralSchema.mcpTokens)
    .innerJoin(centralSchema.users, eq(centralSchema.users.id, centralSchema.mcpTokens.userId))
    .where(eq(centralSchema.mcpTokens.tokenHash, hashMcpToken(bearerToken)))
    .get();

  if (!row) return undefined;
  if (row.revokedAt || row.userDeletedAt) return undefined;
  const expiresAt = Date.parse(row.expiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt <= now.getTime()) return undefined;

  const lastUsed = row.lastUsedAt ? Date.parse(row.lastUsedAt) : 0;
  if (now.getTime() - lastUsed > LAST_USED_WRITE_INTERVAL_MS) {
    await db
      .update(centralSchema.mcpTokens)
      .set({ lastUsedAt: now.toISOString() })
      .where(and(eq(centralSchema.mcpTokens.id, row.id), isNull(centralSchema.mcpTokens.revokedAt)))
      .run();
  }

  return {
    token: bearerToken,
    clientId: row.id,
    scopes: parseMcpScopes(row.scopes),
    expiresAt: Math.floor(expiresAt / 1000),
    extra: { userId: row.userId },
  };
}

/** Pull the caller out of the auth info `withMcpAuth` attached to the request. */
export function callerFromAuthInfo(authInfo: AuthInfo | undefined): McpCaller {
  const userId = authInfo?.extra?.userId;
  if (!authInfo || typeof userId !== 'string') {
    throw new McpToolError('Not authenticated.');
  }
  return {
    userId,
    tokenId: authInfo.clientId,
    scopes: parseMcpScopes(JSON.stringify(authInfo.scopes)),
  };
}

export interface McpFamilyContext {
  familyId: string;
  familyName: string;
  role: Role;
  db: FamilyDatabase;
}

/**
 * What every connector call needs before it touches a family: the user has
 * the claudeConnector experimental flag on, and the token carries the scope
 * the tool requires. `openFamily` runs this; tools that act before a family
 * exists (create_family) run it directly.
 */
export async function requireConnectorAccess(
  centralDb: CentralDatabase,
  caller: McpCaller,
  requiredScope?: McpScope,
): Promise<void> {
  await requireExperimentalFeature(centralDb, caller.userId, 'claudeConnector');

  if (requiredScope && !caller.scopes.includes(requiredScope)) {
    throw new McpToolError(
      requiredScope === 'tree:edit'
        ? "This token cannot change the tree: it lacks the 'tree:edit' scope. The user can reconnect the Claude app and tick tree editing, or create a new token with tree editing under Settings → Labs."
        : `This token lacks the '${requiredScope}' scope. The user can create a token with it under Settings → Labs.`,
    );
  }
}

/**
 * Open one of the caller's families and check what the call needs.
 *
 * `family` is a family id or its exact name (case-insensitive). It may be
 * omitted when the caller belongs to exactly one family. The role comes from
 * `family_members` on every call, so removing someone from a family or
 * lowering their role takes effect immediately for their tokens too.
 */
export async function openFamily(
  centralDb: CentralDatabase,
  caller: McpCaller,
  family: string | undefined,
  permission: Permission,
  requiredScope?: McpScope,
): Promise<McpFamilyContext> {
  await requireConnectorAccess(centralDb, caller, requiredScope);

  const memberships = await fetchActiveMemberships(centralDb, caller.userId);
  if (memberships.length === 0) {
    throw new McpToolError('This account is not a member of any family.');
  }

  let match;
  if (!family) {
    if (memberships.length > 1) {
      throw new McpToolError(
        'This account belongs to several families; pass `family` (see list_families).',
      );
    }
    match = memberships[0];
  } else {
    const byId = memberships.find((m) => m.familyId === family);
    const byName = memberships.filter(
      (m) => m.familyName.trim().toLowerCase() === family.trim().toLowerCase(),
    );
    if (byId) match = byId;
    else if (byName.length === 1) match = byName[0];
    else if (byName.length > 1) {
      throw new McpToolError(`Several families are named "${family}"; pass the family id instead.`);
    } else {
      throw new McpToolError(`No family "${family}" for this account (see list_families).`);
    }
  }

  const role = parseRole(match.role);
  if (!role) throw new McpToolError('Unrecognised role on this membership.');
  requirePermission(role, permission);

  const db = createFamilyDb(match.dbFilename);
  await ensureFamilySchema(db, match.dbFilename);
  return { familyId: match.familyId, familyName: match.familyName, role, db };
}
