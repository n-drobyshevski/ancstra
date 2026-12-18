import { describe, it, expect, beforeEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestCentralDb, type TestCentralDb } from '@ancstra/db/test-fixtures';
import * as centralSchema from '@ancstra/db/central-schema';
import type { CentralDatabase } from '@ancstra/db';
import {
  generateMcpToken,
  hashMcpToken,
  looksLikeMcpToken,
  parseMcpScopes,
} from '@/lib/mcp/tokens';
import { TREE_EDIT_SCOPE } from '@/lib/mcp/token-constants';
import { callerFromAuthInfo, McpToolError, openFamily, verifyMcpToken } from '@/lib/mcp/auth';

vi.mock('@ancstra/db', async (importOriginal) => {
  const original = await importOriginal<typeof import('@ancstra/db')>();
  return {
    ...original,
    createFamilyDb: vi.fn(() => ({ fake: true })),
    ensureFamilySchema: vi.fn(async () => undefined),
  };
});

const NOW = new Date('2026-12-17T12:00:00Z');

let db: TestCentralDb;
const central = () => db as unknown as CentralDatabase;

async function seedUser(id: string, opts: { deleted?: boolean } = {}) {
  await db.insert(centralSchema.users).values({
    id, email: `${id}@example.test`, name: id, deletedAt: opts.deleted ? NOW.toISOString() : null,
  }).run();
}

async function seedToken(userId: string, overrides: Partial<typeof centralSchema.mcpTokens.$inferInsert> = {}) {
  const { token, hash, displayPrefix } = generateMcpToken();
  await db.insert(centralSchema.mcpTokens).values({
    id: `tok-${Math.random().toString(36).slice(2)}`,
    userId,
    name: 'test',
    tokenHash: hash,
    tokenPrefix: displayPrefix,
    scopes: '["research"]',
    expiresAt: new Date(NOW.getTime() + 86_400_000).toISOString(),
    createdAt: NOW.toISOString(),
    ...overrides,
  }).run();
  return token;
}

async function seedFamily(id: string, name: string, userId: string, role: string) {
  const owner = role === 'owner' ? userId : 'u-owner';
  if (owner === 'u-owner') {
    const exists = await db.select().from(centralSchema.users).where(eq(centralSchema.users.id, 'u-owner')).get();
    if (!exists) await seedUser('u-owner');
  }
  await db.insert(centralSchema.familyRegistry).values({ id, name, ownerId: owner, dbFilename: `${id}.db` }).run();
  await db.insert(centralSchema.familyMembers).values({ id: `m-${id}-${userId}`, familyId: id, userId, role: role as 'editor' }).run();
}

async function enableConnector(userId: string) {
  await db.update(centralSchema.platformSettings).set({ experimentalFeaturesAllowUsers: 1 }).run();
  await db.insert(centralSchema.userPreferences).values({ userId, experimentalEnabled: 1 }).run();
}

beforeEach(async () => {
  db = createTestCentralDb();
  await seedUser('u-alice');
});

describe('token helpers', () => {
  it('generates tokens that pass the shape check and hash deterministically', () => {
    const { token, hash, displayPrefix } = generateMcpToken();
    expect(looksLikeMcpToken(token)).toBe(true);
    expect(hashMcpToken(token)).toBe(hash);
    expect(token.startsWith(displayPrefix)).toBe(true);
    expect(hash).not.toContain(token);
  });

  it('rejects malformed tokens before any lookup', () => {
    expect(looksLikeMcpToken(undefined)).toBe(false);
    expect(looksLikeMcpToken('Bearer abc')).toBe(false);
    expect(looksLikeMcpToken('anc_mcp_short')).toBe(false);
    expect(looksLikeMcpToken('anc_mcp_' + 'a'.repeat(43) + ' or 1=1')).toBe(false);
  });

  it('always includes research and drops unknown scopes', () => {
    expect(parseMcpScopes('["promote","admin"]')).toEqual(['research', 'promote']);
    expect(parseMcpScopes('not json')).toEqual(['research']);
    expect(parseMcpScopes(null)).toEqual(['research']);
  });

  it('accepts tree:edit and keeps it separate from promote', () => {
    expect(parseMcpScopes('["research","tree:edit"]')).toEqual(['research', 'tree:edit']);
    expect(parseMcpScopes('["tree:edit"]')).toEqual(['research', 'tree:edit']);
    expect(parseMcpScopes('["research","promote"]')).not.toContain('tree:edit');
  });
});

describe('verifyMcpToken', () => {
  it('accepts a valid token and records last use', async () => {
    const token = await seedToken('u-alice', { scopes: '["research","promote"]' });
    const info = await verifyMcpToken(central(), token, NOW);
    expect(info?.extra?.userId).toBe('u-alice');
    expect(info?.scopes).toEqual(['research', 'promote']);
    const row = await db.select().from(centralSchema.mcpTokens).get();
    expect(row?.lastUsedAt).toBe(NOW.toISOString());
  });

  it('rejects unknown, revoked and expired tokens', async () => {
    expect(await verifyMcpToken(central(), generateMcpToken().token, NOW)).toBeUndefined();
    const revoked = await seedToken('u-alice', { revokedAt: NOW.toISOString() });
    expect(await verifyMcpToken(central(), revoked, NOW)).toBeUndefined();
    const expired = await seedToken('u-alice', { expiresAt: new Date(NOW.getTime() - 1).toISOString() });
    expect(await verifyMcpToken(central(), expired, NOW)).toBeUndefined();
  });

  it('rejects tokens of soft-deleted users', async () => {
    await seedUser('u-gone', { deleted: true });
    const token = await seedToken('u-gone');
    expect(await verifyMcpToken(central(), token, NOW)).toBeUndefined();
  });
});

describe('openFamily', () => {
  const caller = { userId: 'u-alice', tokenId: 't1', scopes: ['research' as const] };

  it('requires the claudeConnector experimental feature', async () => {
    await seedFamily('f1', 'Smiths', 'u-alice', 'editor');
    await expect(openFamily(central(), caller, undefined, 'tree:view')).rejects.toThrow(/claudeConnector/);
  });

  it('defaults to the only family and resolves by id or name', async () => {
    await enableConnector('u-alice');
    await seedFamily('f1', 'Smiths', 'u-alice', 'editor');
    expect((await openFamily(central(), caller, undefined, 'tree:view')).familyId).toBe('f1');
    expect((await openFamily(central(), caller, 'smiths', 'tree:view')).familyId).toBe('f1');
    expect((await openFamily(central(), caller, 'f1', 'tree:view')).role).toBe('editor');
  });

  it('asks for a family when there are several, and refuses foreign ones', async () => {
    await enableConnector('u-alice');
    await seedFamily('f1', 'Smiths', 'u-alice', 'editor');
    await seedFamily('f2', 'Novaks', 'u-alice', 'viewer');
    await expect(openFamily(central(), caller, undefined, 'tree:view')).rejects.toThrow(McpToolError);
    await expect(openFamily(central(), caller, 'Joneses', 'tree:view')).rejects.toThrow(/No family/);
  });

  it('checks the current role, not the token', async () => {
    await enableConnector('u-alice');
    await seedFamily('f2', 'Novaks', 'u-alice', 'viewer');
    await expect(openFamily(central(), caller, 'f2', 'tree:view')).resolves.toBeTruthy();
    await expect(openFamily(central(), caller, 'f2', 'ai:research')).rejects.toThrow(/ai:research/);
  });

  it('requires the promote scope for promotion', async () => {
    await enableConnector('u-alice');
    await seedFamily('f1', 'Smiths', 'u-alice', 'owner');
    await expect(openFamily(central(), caller, 'f1', 'person:create', 'promote')).rejects.toThrow(/promote/);
    const promoter = { ...caller, scopes: ['research' as const, 'promote' as const] };
    await expect(openFamily(central(), promoter, 'f1', 'person:create', 'promote')).resolves.toBeTruthy();
  });

  it('requires the tree:edit scope and says how to get it', async () => {
    await enableConnector('u-alice');
    await seedFamily('f1', 'Smiths', 'u-alice', 'owner');
    const promoter = { ...caller, scopes: ['research' as const, 'promote' as const] };
    await expect(openFamily(central(), promoter, 'f1', 'person:edit', TREE_EDIT_SCOPE)).rejects.toThrow(/tree editing/);
    const editor = { ...caller, scopes: ['research' as const, 'tree:edit' as const] };
    await expect(openFamily(central(), editor, 'f1', 'person:edit', TREE_EDIT_SCOPE)).resolves.toBeTruthy();
  });

  it('still enforces the family role for a tree:edit token', async () => {
    await enableConnector('u-alice');
    await seedFamily('f2', 'Novaks', 'u-alice', 'viewer');
    const editor = { ...caller, scopes: ['research' as const, 'tree:edit' as const] };
    await expect(openFamily(central(), editor, 'f2', 'person:edit', TREE_EDIT_SCOPE)).rejects.toThrow(/person:edit/);
  });

  it('stops working once the membership is deactivated', async () => {
    await enableConnector('u-alice');
    await seedFamily('f1', 'Smiths', 'u-alice', 'editor');
    await db.update(centralSchema.familyMembers).set({ isActive: 0 }).run();
    await expect(openFamily(central(), caller, 'f1', 'tree:view')).rejects.toThrow(/not a member/);
  });
});

describe('callerFromAuthInfo', () => {
  it('throws without auth info', () => {
    expect(() => callerFromAuthInfo(undefined)).toThrow(McpToolError);
  });
});
