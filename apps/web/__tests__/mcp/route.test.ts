/**
 * End to end through the real `/api/mcp` route: bearer auth, the MCP
 * protocol layer, tool registration and the tool bodies, against a real
 * family database built with the same DDL as production
 * (runFamilySchemaDDL + ensureFamilySchema) in a temp file.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { createTestCentralDb, type TestCentralDb } from '@ancstra/db/test-fixtures';
import * as centralSchema from '@ancstra/db/central-schema';
import { createFamilyDb, ensureFamilySchema } from '@ancstra/db';
import { runFamilySchemaDDL } from '@ancstra/db/turso';
import { generateMcpToken } from '@/lib/mcp/tokens';

let central: TestCentralDb;

vi.mock('@/lib/db-singleton', () => ({
  getCentralDb: async () => central,
  getCentralDbSync: () => central,
}));
vi.mock('next/cache', () => ({ revalidateTag: vi.fn(), updateTag: vi.fn() }));

const { POST } = await import('@/app/api/mcp/route');

let tmpDir: string;
let familyUrl: string;
let familyDb: ReturnType<typeof createFamilyDb>;
const NOW = new Date().toISOString();

async function seedToken(scopes: string[]) {
  const { token, hash, displayPrefix } = generateMcpToken();
  await central.insert(centralSchema.mcpTokens).values({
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
async function rpc(token: string | null, method: string, params: Record<string, unknown> = {}) {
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

async function callTool(token: string, name: string, args: Record<string, unknown>) {
  const { status, body } = await rpc(token, 'tools/call', { name, arguments: args });
  expect(status).toBe(200);
  const result = body.result as { content: Array<{ text: string }>; isError?: boolean };
  const text = result.content[0]?.text ?? '';
  return { isError: Boolean(result.isError), text, data: result.isError ? null : JSON.parse(text) };
}

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-mcp-'));
  familyUrl = `file:${path.join(tmpDir, 'family.db')}`;
  await runFamilySchemaDDL(familyUrl);
  familyDb = createFamilyDb(familyUrl);
  await ensureFamilySchema(familyDb, familyUrl);

  const person = async (id: string, given: string, surname: string, living: boolean, birth?: string) => {
    await familyDb.run(sql`INSERT INTO persons (id, sex, is_living, created_at, updated_at) VALUES (${id}, 'M', ${living ? 1 : 0}, ${NOW}, ${NOW})`);
    await familyDb.run(sql`INSERT INTO person_names (id, person_id, given_name, surname, is_primary, created_at) VALUES (${`n-${id}`}, ${id}, ${given}, ${surname}, 1, ${NOW})`);
    if (birth) {
      await familyDb.run(sql`INSERT INTO events (id, event_type, date_original, person_id, created_at, updated_at) VALUES (${`e-${id}`}, 'birth', ${birth}, ${id}, ${NOW}, ${NOW})`);
    }
  };
  await person('p-jan', 'Jan', 'Nowak', false, '1850');
  await person('p-ewa', 'Ewa', 'Nowak', true);
});

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(async () => {
  central = createTestCentralDb();
  await central.insert(centralSchema.users).values({ id: 'u-alice', email: 'alice@example.test', name: 'Alice' }).run();
  await central.insert(centralSchema.familyRegistry).values({ id: 'f1', name: 'Nowaks', ownerId: 'u-alice', dbFilename: familyUrl }).run();
  await central.insert(centralSchema.familyMembers).values({ id: 'm1', familyId: 'f1', userId: 'u-alice', role: 'owner' }).run();
  await central.update(centralSchema.platformSettings).set({ experimentalFeaturesAllowUsers: 1 }).run();
  await central.insert(centralSchema.userPreferences).values({ userId: 'u-alice', experimentalEnabled: 1 }).run();
});

describe('/api/mcp', () => {
  it('answers 401 without a valid token', async () => {
    expect((await rpc(null, 'tools/list')).status).toBe(401);
    expect((await rpc(generateMcpToken().token, 'tools/list')).status).toBe(401);
  });

  it('lists the tools', async () => {
    const token = await seedToken(['research']);
    const { status, body } = await rpc(token, 'tools/list');
    expect(status).toBe(200);
    const names = (body.result.tools as Array<{ name: string }>).map((t) => t.name).sort();
    expect(names).toEqual([
      'add_facts', 'build_factsheet', 'find_research_gaps', 'get_factsheet', 'get_person', 'get_research_links',
      'link_factsheets', 'list_families', 'list_research', 'promote_factsheet', 'propose_relationship',
      'save_source', 'search_people', 'search_record_archives', 'start_thread',
    ]);
  });

  it('reads the tree and hides living people', async () => {
    const token = await seedToken(['research']);
    const families = await callTool(token, 'list_families', {});
    expect(families.data.families).toEqual([{ id: 'f1', name: 'Nowaks', role: 'owner' }]);

    const jan = await callTool(token, 'get_person', { person_id: 'p-jan' });
    expect(jan.data.name).toBe('Jan Nowak');
    expect(jan.data.events[0]).toMatchObject({ type: 'birth', date: '1850' });

    const ewa = await callTool(token, 'get_person', { person_id: 'p-ewa' });
    expect(ewa.data).toMatchObject({ id: 'p-ewa', name: 'Living person', living: true });
    expect(ewa.data.events).toBeUndefined();
  });

  it('saves research but refuses facts without a source and promotion without the scope', async () => {
    const token = await seedToken(['research']);
    const thread = await callTool(token, 'start_thread', { title: 'Parents of Jan Nowak', person_id: 'p-jan' });
    expect(thread.isError).toBe(false);

    const source = await callTool(token, 'save_source', {
      title: 'Parish register, Kraków, baptisms 1850',
      url: 'https://example.org/records/1850-12',
      excerpt: 'Jan, son of Piotr Nowak and Anna z Kowalskich, baptised 3 March 1850',
      person_ids: ['p-jan'],
      thread_id: thread.data.threadId,
    });
    expect(source.isError).toBe(false);
    const again = await callTool(token, 'save_source', {
      title: 'same page', url: 'https://example.org/records/1850-12', excerpt: 'Jan, son of Piotr Nowak and Anna z Kowalskich',
    });
    expect(again.data).toEqual({ sourceId: source.data.sourceId, alreadySaved: true });

    const orphan = await callTool(token, 'add_facts', {
      source_id: 'nope', facts: [{ type: 'name', value: 'Piotr Nowak', confidence: 'high' }],
    });
    expect(orphan.isError).toBe(true);

    const facts = await callTool(token, 'add_facts', {
      source_id: source.data.sourceId,
      thread_id: thread.data.threadId,
      facts: [
        { type: 'name', value: 'Piotr Nowak', confidence: 'high' },
        { type: 'child_name', value: 'Jan Nowak', confidence: 'high' },
      ],
    });
    expect(facts.data.factIds).toHaveLength(2);

    const sheet = await callTool(token, 'build_factsheet', {
      title: 'Piotr Nowak (father of Jan, fl. 1850)',
      fact_ids: facts.data.factIds,
      ready: true,
      thread_id: thread.data.threadId,
    });
    expect(sheet.isError).toBe(false);

    const detail = await callTool(token, 'get_factsheet', { factsheet_id: sheet.data.factsheetId });
    expect(detail.data.status).toBe('ready');
    expect(detail.data.facts).toHaveLength(2);

    const promote = await callTool(token, 'promote_factsheet', {
      factsheet_id: sheet.data.factsheetId, mode: 'create', reason: 'The user asked to add Piotr to the tree.',
    });
    expect(promote.isError).toBe(true);
    expect(promote.text).toMatch(/promote' scope/);

    const people = await familyDb.all<{ n: number }>(sql`SELECT COUNT(*) AS n FROM persons`);
    expect(people[0].n).toBe(2);
  });

  it('promotes a ready factsheet with the promote scope', async () => {
    const token = await seedToken(['research', 'promote']);
    const source = await callTool(token, 'save_source', {
      title: 'Grave of Maria Wiśniewska', url: 'https://example.org/graves/42', excerpt: 'Maria Wiśniewska, born 1871, died 1940',
    });
    const facts = await callTool(token, 'add_facts', {
      source_id: source.data.sourceId,
      facts: [
        { type: 'name', value: 'Maria Wiśniewska', confidence: 'high' },
        { type: 'birth_date', value: '1871', confidence: 'medium' },
      ],
    });
    const draft = await callTool(token, 'build_factsheet', { title: 'Maria Wiśniewska (1871-1940)', fact_ids: facts.data.factIds });
    const notReady = await callTool(token, 'promote_factsheet', {
      factsheet_id: draft.data.factsheetId, mode: 'create', reason: 'The user asked to add Maria to the tree.',
    });
    expect(notReady.text).toMatch(/only ready factsheets/);

    await callTool(token, 'build_factsheet', { factsheet_id: draft.data.factsheetId, ready: true });
    const promoted = await callTool(token, 'promote_factsheet', {
      factsheet_id: draft.data.factsheetId, mode: 'create', reason: 'The user asked to add Maria to the tree.',
    });
    expect(promoted.isError).toBe(false);
    expect(promoted.data.personIds).toHaveLength(1);

    const activity = await central.select().from(centralSchema.activityFeed).all();
    expect(activity.map((a) => a.action)).toEqual(['person_added']);
    expect(JSON.parse(activity[0].metadata ?? '{}')).toMatchObject({ via: 'mcp', tokenId: 'tok-research-promote' });
  });
});
