import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createTestCentralDb, type TestCentralDb } from '@ancstra/db/test-fixtures';
import * as centralSchema from '@ancstra/db/central-schema';
import { appRouter } from '@/server/api/routers/_app';
import { createCallerFactory } from '@/server/api/trpc';
import type { BaseContext } from '@/server/api/init';
import { hashMcpToken, MAX_ACTIVE_MCP_TOKENS } from '@/lib/mcp/tokens';

vi.mock('@/auth', () => ({ auth: vi.fn(async () => null) }));
vi.mock('next/cache', () => ({
  updateTag: vi.fn(),
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
  revalidateTag: vi.fn(),
}));

const createCaller = createCallerFactory(appRouter);

function makeCtx(db: TestCentralDb, userId: string): BaseContext {
  return {
    session: { user: { id: userId } } as never,
    userId,
    familyId: null,
    role: null,
    actualRole: null,
    dbFilename: null,
    familyDb: null,
    centralDb: db as never,
  };
}

let db: TestCentralDb;

beforeEach(async () => {
  db = createTestCentralDb();
  for (const id of ['u-alice', 'u-bob']) {
    await db.insert(centralSchema.users).values({ id, email: `${id}@example.test`, name: id }).run();
  }
});

describe('mcpTokens', () => {
  it('creates a token, stores only its hash and lists it without the secret', async () => {
    const alice = createCaller(makeCtx(db, 'u-alice'));
    const created = await alice.mcpTokens.create({ name: 'Laptop', expiresInDays: 30 });
    expect(created.token).toMatch(/^anc_mcp_/);
    expect(created.scopes).toEqual(['research']);

    const row = await db.select().from(centralSchema.mcpTokens).get();
    expect(row?.tokenHash).toBe(hashMcpToken(created.token));
    expect(JSON.stringify(row)).not.toContain(created.token);

    const list = await alice.mcpTokens.list();
    expect(list).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain(created.token);
    expect(list[0]).toMatchObject({ name: 'Laptop', scopes: ['research'], expired: false });
  });

  it('adds the promote scope only when asked', async () => {
    const alice = createCaller(makeCtx(db, 'u-alice'));
    const created = await alice.mcpTokens.create({ name: 'Promoter', expiresInDays: 90, allowPromote: true });
    expect(created.scopes).toEqual(['research', 'promote']);
  });

  it('adds tree:edit only when asked, via scopes or alone', async () => {
    const alice = createCaller(makeCtx(db, 'u-alice'));
    const plain = await alice.mcpTokens.create({ name: 'Plain', expiresInDays: 90 });
    expect(plain.scopes).toEqual(['research']);
    const editor = await alice.mcpTokens.create({ name: 'Editor', expiresInDays: 90, scopes: ['tree:edit'] });
    expect(editor.scopes).toEqual(['research', 'tree:edit']);
    const both = await alice.mcpTokens.create({ name: 'Both', expiresInDays: 90, allowPromote: true, scopes: ['tree:edit'] });
    expect(both.scopes).toEqual(['research', 'promote', 'tree:edit']);
    await expect(
      alice.mcpTokens.create({ name: 'Bad', expiresInDays: 90, scopes: ['research' as never] }),
    ).rejects.toThrow();
  });

  it('rejects expiry values outside the allowed set', async () => {
    const alice = createCaller(makeCtx(db, 'u-alice'));
    await expect(alice.mcpTokens.create({ name: 'x', expiresInDays: 10000 })).rejects.toThrow();
  });

  it('keeps tokens private to their owner', async () => {
    const alice = createCaller(makeCtx(db, 'u-alice'));
    const bob = createCaller(makeCtx(db, 'u-bob'));
    const created = await alice.mcpTokens.create({ name: 'Laptop', expiresInDays: 30 });
    expect(await bob.mcpTokens.list()).toEqual([]);
    await expect(bob.mcpTokens.revoke({ id: created.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await alice.mcpTokens.revoke({ id: created.id });
    expect(await alice.mcpTokens.list()).toEqual([]);
  });

  it(`caps active tokens at ${MAX_ACTIVE_MCP_TOKENS}`, async () => {
    const alice = createCaller(makeCtx(db, 'u-alice'));
    for (let i = 0; i < MAX_ACTIVE_MCP_TOKENS; i++) {
      await alice.mcpTokens.create({ name: `t${i}`, expiresInDays: 30 });
    }
    await expect(alice.mcpTokens.create({ name: 'one more', expiresInDays: 30 })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('rejects unauthenticated callers', async () => {
    const anon = createCaller({ ...makeCtx(db, 'u-alice'), session: null, userId: null });
    await expect(anon.mcpTokens.list()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });
});
