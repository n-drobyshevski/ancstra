/**
 * get_research_links through the real `/api/mcp` route (same harness as route.test.ts).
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
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-mcp-links-'));
  familyUrl = `file:${path.join(tmpDir, 'family.db')}`;
  await runFamilySchemaDDL(familyUrl);
  familyDb = createFamilyDb(familyUrl);
  await ensureFamilySchema(familyDb, familyUrl);

  const person = async (id: string, given: string, surname: string, living: boolean) => {
    await familyDb.run(sql`INSERT INTO persons (id, sex, is_living, created_at, updated_at) VALUES (${id}, 'M', ${living ? 1 : 0}, ${NOW}, ${NOW})`);
    await familyDb.run(sql`INSERT INTO person_names (id, person_id, given_name, surname, is_primary, created_at) VALUES (${`n-${id}`}, ${id}, ${given}, ${surname}, 1, ${NOW})`);
    await familyDb.run(sql`INSERT INTO events (id, event_type, date_original, place_text, person_id, created_at, updated_at) VALUES (${`b-${id}`}, 'birth', '12 MAR 1890', 'Minsk', ${id}, ${NOW}, ${NOW})`);
  };
  await person('p-jan', 'Jan', 'Kowalewski', false);
  await person('p-ewa', 'Ewa', 'Zielinska', true);
  await familyDb.run(sql`INSERT INTO events (id, event_type, date_original, person_id, created_at, updated_at) VALUES ('d-p-jan', 'death', 'ABT 1951', 'p-jan', ${NOW}, ${NOW})`);
});

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(async () => {
  central = createTestCentralDb();
  await central.insert(centralSchema.users).values({ id: 'u-alice', email: 'alice@example.test', name: 'Alice' }).run();
  await central.insert(centralSchema.familyRegistry).values({ id: 'f1', name: 'Kowalewskis', ownerId: 'u-alice', dbFilename: familyUrl }).run();
  await central.insert(centralSchema.familyMembers).values({ id: 'm1', familyId: 'f1', userId: 'u-alice', role: 'owner' }).run();
  await central.update(centralSchema.platformSettings).set({ experimentalFeaturesAllowUsers: 1 }).run();
  await central.insert(centralSchema.userPreferences).values({ userId: 'u-alice', experimentalEnabled: 1 }).run();
  await familyDb.run(sql`DELETE FROM research_link_pins`);
  await familyDb.run(sql`DELETE FROM research_links`);
});

type Link = {
  key: string; name: string; url: string; home_url: string; host: string; region: string;
  category: string; languages: string[]; custom: boolean; pinned: boolean; prefilled: boolean;
  template_status: string | null;
};

describe('get_research_links', () => {
  it('prefills FamilySearch and OBD Memorial for a deceased person', async () => {
    const token = await seedToken(['research']);
    const { isError, data } = await callTool(token, 'get_research_links', { person_id: 'p-jan' });
    expect(isError).toBe(false);
    expect(data.prefilled).toBe(true);
    expect(data.person).toEqual({
      id: 'p-jan', name: 'Jan Kowalewski', birth_year: 1890, death_year: 1951, birth_place: 'Minsk',
    });
    const links = data.links as Link[];
    const fs = links.find((l) => l.key === 'builtin:familysearch')!;
    expect(fs.prefilled).toBe(true);
    expect(fs.url).toContain('Kowalewski');
    expect(fs.url).not.toBe(fs.home_url);
    expect(fs.host).toBe('www.familysearch.org');
    const obd = links.find((l) => l.key === 'builtin:obd-memorial')!;
    expect(obd.url).toContain('Kowalewski');
    expect(obd.template_status).toBeTruthy();
    expect(obd.pinned).toBe(false);
  });

  it('gives a living person home URLs and never their name', async () => {
    const token = await seedToken(['research']);
    const { data, text } = await callTool(token, 'get_research_links', { person_id: 'p-ewa' });
    expect(data.prefilled).toBe(false);
    expect(data.person).toEqual({ id: 'p-ewa' });
    expect(data.note).toMatch(/living/i);
    for (const l of data.links as Link[]) {
      expect(l.prefilled).toBe(false);
      if (!l.custom) expect(l.url).toBe(l.home_url);
    }
    expect(text).not.toMatch(/Ewa|Zielinska|1890/);
  });

  it('puts the caller\'s pins first, then custom links, then the catalogue, ignoring other users\' pins', async () => {
    await familyDb.run(sql`INSERT INTO research_links (id, name, url_template, region, category, created_by, created_at, updated_at) VALUES ('c1', 'Parish site', 'https://parish.example.test/search?q={fullName}', 'pl', 'vital', 'u-alice', ${NOW}, ${NOW})`);
    await familyDb.run(sql`INSERT INTO research_link_pins (user_id, link_key, created_at) VALUES ('u-alice', 'builtin:jewishgen', '2026-01-01T00:00:00.000Z'), ('u-alice', 'custom:c1', '2026-01-02T00:00:00.000Z'), ('u-bob', 'builtin:bing', '2026-01-01T00:00:00.000Z')`);
    const token = await seedToken(['research']);
    const { data } = await callTool(token, 'get_research_links', { person_id: 'p-jan' });
    const links = data.links as Link[];
    expect(links.slice(0, 2).map((l) => l.key)).toEqual(['builtin:jewishgen', 'custom:c1']);
    expect(links.filter((l) => l.pinned).map((l) => l.key)).toEqual(['builtin:jewishgen', 'custom:c1']);
    expect(links.find((l) => l.key === 'builtin:bing')!.pinned).toBe(false);
    const custom = links.find((l) => l.key === 'custom:c1')!;
    expect(custom).toMatchObject({ custom: true, prefilled: true, host: 'parish.example.test' });
    expect(custom.url).toContain('Jan%20Kowalewski');

    await familyDb.run(sql`DELETE FROM research_link_pins`);
    const unpinned = (await callTool(token, 'get_research_links', {})).data.links as Link[];
    expect(unpinned[0].key).toBe('custom:c1');
    expect(unpinned[0].prefilled).toBe(false);
    expect(unpinned[0].url).not.toContain('%20');
    expect(unpinned[1].custom).toBe(false);
  });

  it('filters by region and category', async () => {
    await familyDb.run(sql`INSERT INTO research_links (id, name, url_template, region, category, created_by, created_at, updated_at) VALUES ('c2', 'Elsewhere', 'https://x.example.test/?q={surname}', 'global', 'web', 'u-alice', ${NOW}, ${NOW})`);
    const token = await seedToken(['research']);
    const pl = (await callTool(token, 'get_research_links', { region: 'pl' })).data.links as Link[];
    expect(pl.length).toBeGreaterThan(0);
    expect(pl.every((l) => l.region === 'pl')).toBe(true);
    const jewish = (await callTool(token, 'get_research_links', { category: 'jewish', region: 'global' })).data.links as Link[];
    expect(jewish.map((l) => l.key)).toEqual(expect.arrayContaining(['builtin:jewishgen', 'builtin:yad-vashem']));
    expect(jewish.every((l) => l.category === 'jewish')).toBe(true);
    const bad = await rpc(token, 'tools/call', { name: 'get_research_links', arguments: { region: 'mars' } });
    expect(bad.body.result.isError ?? Boolean(bad.body.error)).toBeTruthy();
  });

  it('reports an unknown person', async () => {
    const token = await seedToken(['research']);
    const res = await callTool(token, 'get_research_links', { person_id: 'nope' });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/No person nope/);
  });

  it('refuses a role without research access', async () => {
    await central.update(centralSchema.familyMembers).set({ role: 'viewer' }).run();
    const token = await seedToken(['research']);
    const res = await callTool(token, 'get_research_links', { person_id: 'p-jan' });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/^Not allowed/);
  });
});
