/**
 * Shared harness for end-to-end MCP tests through the real `/api/mcp` route:
 * bearer auth, the protocol layer, tool registration and tool bodies against
 * a real family database built with the production DDL
 * (runFamilySchemaDDL + ensureFamilySchema) in a temp file.
 *
 * Usage (top level of a test file):
 *   const mcp = setupMcpFamily({ familyName: 'Testovas', seed: async (db) => { ... } });
 *   ... await callTool(await seedToken(mcp, ['research']), 'list_families', {});
 *
 * Importing this module registers the `@/lib/db-singleton` and `next/cache`
 * mocks, so it must be imported before anything that loads the route.
 */
import { expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { createTestCentralDb, type TestCentralDb } from '@ancstra/db/test-fixtures';
import * as centralSchema from '@ancstra/db/central-schema';
import { parseDateToSort } from '@ancstra/shared';
import { createFamilyDb, ensureFamilySchema } from '@ancstra/db';
import { runFamilySchemaDDL } from '@ancstra/db/turso';
import { generateMcpToken } from '@/lib/mcp/tokens';

type FamilyDb = ReturnType<typeof createFamilyDb>;

let current: TestCentralDb;

vi.mock('@/lib/db-singleton', () => ({
  getCentralDb: async () => current,
  getCentralDbSync: () => current,
}));
vi.mock('next/cache', () => ({ revalidateTag: vi.fn(), updateTag: vi.fn() }));

export const NOW = new Date().toISOString();

export interface McpFamilyContext {
  readonly central: TestCentralDb;
  readonly familyDb: FamilyDb;
  readonly familyUrl: string;
}

export interface UseMcpFamilyOptions {
  /** Name of the single family `u-alice` owns. */
  familyName: string;
  /** Runs once, after the family schema exists. */
  seed?: (db: FamilyDb) => Promise<void>;
  /** Runs before each test, after central rows are re-created. */
  beforeEachTest?: (ctx: McpFamilyContext) => Promise<void>;
  tmpPrefix?: string;
}

/**
 * Registers beforeAll/beforeEach/afterAll hooks that build a temp family DB
 * and a fresh central DB (user `u-alice`, owner of family `f1`) per test.
 */
export function setupMcpFamily(opts: UseMcpFamilyOptions): McpFamilyContext {
  let tmpDir = '';
  let familyUrl = '';
  let familyDb: FamilyDb;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), opts.tmpPrefix ?? 'ancstra-mcp-'));
    familyUrl = `file:${path.join(tmpDir, 'family.db')}`;
    await runFamilySchemaDDL(familyUrl);
    familyDb = createFamilyDb(familyUrl);
    await ensureFamilySchema(familyDb, familyUrl);
    await opts.seed?.(familyDb);
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const ctx: McpFamilyContext = {
    get central() { return current; },
    get familyDb() { return familyDb; },
    get familyUrl() { return familyUrl; },
  };

  beforeEach(async () => {
    current = createTestCentralDb();
    await current.insert(centralSchema.users).values({ id: 'u-alice', email: 'alice@example.test', name: 'Alice' }).run();
    await current.insert(centralSchema.familyRegistry).values({ id: 'f1', name: opts.familyName, ownerId: 'u-alice', dbFilename: familyUrl }).run();
    await current.insert(centralSchema.familyMembers).values({ id: 'm1', familyId: 'f1', userId: 'u-alice', role: 'owner' }).run();
    await current.update(centralSchema.platformSettings).set({ experimentalFeaturesAllowUsers: 1 }).run();
    await current.insert(centralSchema.userPreferences).values({ userId: 'u-alice', experimentalEnabled: 1 }).run();
    await opts.beforeEachTest?.(ctx);
  });

  return ctx;
}

/** Insert a person with a primary name and optional birth/death events. */
export async function insertPerson(
  db: FamilyDb,
  p: { id: string; given: string; surname: string; living?: boolean; sex?: 'M' | 'F' | 'U'; birth?: string; death?: string; birthPlace?: string },
) {
  await db.run(sql`INSERT INTO persons (id, sex, is_living, created_at, updated_at) VALUES (${p.id}, ${p.sex ?? 'M'}, ${p.living ? 1 : 0}, ${NOW}, ${NOW})`);
  await db.run(sql`INSERT INTO person_names (id, person_id, given_name, surname, is_primary, created_at) VALUES (${`n-${p.id}`}, ${p.id}, ${p.given}, ${p.surname}, 1, ${NOW})`);
  if (p.birth) {
    await db.run(sql`INSERT INTO events (id, event_type, date_original, date_sort, place_text, person_id, created_at, updated_at) VALUES (${`b-${p.id}`}, 'birth', ${p.birth}, ${parseDateToSort(p.birth)}, ${p.birthPlace ?? null}, ${p.id}, ${NOW}, ${NOW})`);
  }
  if (p.death) {
    await db.run(sql`INSERT INTO events (id, event_type, date_original, date_sort, person_id, created_at, updated_at) VALUES (${`d-${p.id}`}, 'death', ${p.death}, ${parseDateToSort(p.death)}, ${p.id}, ${NOW}, ${NOW})`);
  }
}

export async function seedToken(ctx: McpFamilyContext, scopes: string[]) {
  const { token, hash, displayPrefix } = generateMcpToken();
  await ctx.central.insert(centralSchema.mcpTokens).values({
    id: `tok-${scopes.join('-')}`,
    userId: 'u-alice',
    name: 'test',
    tokenHash: hash,
    tokenPrefix: displayPrefix,
    scopes: JSON.stringify(scopes),
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    createdAt: NOW,
  }).run();
  return token;
}

let rpcId = 0;
export async function rpc(token: string | null, method: string, params: Record<string, unknown> = {}) {
  const { POST } = await import('@/app/api/mcp/route');
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': '2025-06-18',
  };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await POST(new Request('http://localhost/api/mcp', {
    method: 'POST',
    headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  }));
  const text = await res.text();
  // Streamable HTTP may answer as SSE: take the last `data:` line.
  const dataLine = text.split('\n').filter((l) => l.startsWith('data:')).pop();
  const body = text.trim() === '' ? null : JSON.parse(dataLine ? dataLine.slice(5) : text);
  return { status: res.status, body };
}

export async function callTool(token: string, name: string, args: Record<string, unknown>) {
  const { status, body } = await rpc(token, 'tools/call', { name, arguments: args });
  expect(status).toBe(200);
  const result = body.result as { content: Array<{ text: string }>; isError?: boolean };
  const text = result.content[0]?.text ?? '';
  return { isError: Boolean(result.isError), text, data: result.isError ? null : JSON.parse(text) };
}
