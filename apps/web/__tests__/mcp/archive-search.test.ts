/**
 * search_record_archives through the real `/api/mcp` route with `fetch` mocked (harness copied from research-links.test.ts).
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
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
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-mcp-archives-'));
  familyUrl = `file:${path.join(tmpDir, 'family.db')}`;
  await runFamilySchemaDDL(familyUrl);
  familyDb = createFamilyDb(familyUrl);
  await ensureFamilySchema(familyDb, familyUrl);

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
  delete process.env['NARA_API_KEY'];
  delete process.env['SEARXNG_URL'];
  delete process.env['BRAVE_API_KEY'];
});


type Source = {
  id: string; kind: string; status: string; access?: string; reason?: string; count?: number;
  url?: string; prefilled?: boolean; variantUrls?: Array<{ surname: string; url: string }>;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push({ url, init });
    return handler(url, init);
  });
  return calls;
}

describe('search_record_archives', () => {
  it('one failing source does not break the response; every source has a status', async () => {
    const token = await seedToken(['research']);
    const calls = stubFetch((url) => {
      if (url.startsWith('https://api.wikitree.com/')) {
        return Response.json([{ searchResults: [{ Id: 1, Name: 'Nowak-1', FirstName: 'Jan', LastNameAtBirth: 'Nowak', BirthDate: '1850-00-00', IsLiving: 0 }] }]);
      }
      if (url.startsWith('https://www.loc.gov/')) throw new TypeError('network down');
      return new Response('nope', { status: 500 });
    });
    const { isError, data } = await callTool(token, 'search_record_archives', {
      query: 'Jan Nowak', given_name: 'Jan', surname: 'Nowak', surname_variants: ['Novak'],
    });
    expect(isError).toBe(false);
    const by = Object.fromEntries((data.sources as Source[]).map((s) => [s.id, s]));
    expect(by.nara).toMatchObject({ status: 'unavailable', reason: 'NARA_API_KEY is not configured' });
    expect(by.chronicling_america).toMatchObject({ status: 'unavailable', reason: 'Chronicling America request failed' });
    expect(by.wikitree.kind).toBe('automated');
    expect(['found', 'empty']).toContain(by.wikitree.status);
    expect(by.domain_search).toBeUndefined(); // no search backend configured
    // wikitree asked twice (query + the caller's variant), through the honest User-Agent
    const wt = calls.filter((c) => c.url.startsWith('https://api.wikitree.com/'));
    expect(wt.length).toBe(2);
    expect((wt[0]!.init!.headers as Record<string, string>)['User-Agent']).toMatch(/^AncstraResearchBot\//);
    expect(data.warnings.join(' ')).toMatch(/region/);
  }, 20_000);

  it('returns prefilled manual links for the requested region only', async () => {
    const token = await seedToken(['research']);
    stubFetch(() => Response.json([{ searchResults: [] }]));
    const { data } = await callTool(token, 'search_record_archives', {
      query: 'Jan Kowalewski', given_name: 'Jan', surname: 'Kowalewski', birth_year: 1890,
      region: 'ru-ua', providers: ['wikitree'], surname_variants: ['Kovalevsky'],
    });
    const sources = data.sources as Source[];
    const obd = sources.find((s) => s.id === 'obd-memorial')!;
    expect(obd).toMatchObject({ status: 'manual', access: 'manual', prefilled: true });
    expect(obd.url).toContain('Kowalewski');
    expect(obd.variantUrls?.[0]).toMatchObject({ surname: 'Kovalevsky' });
    expect(sources.find((s) => s.id === 'pamyat-naroda')).toMatchObject({ status: 'manual', access: 'blocked' });
    expect(sources.some((s) => s.id === 'szukajwarchiwach')).toBe(false); // pl
    expect(sources.some((s) => s.id === 'janka')).toBe(false); // by-lt
    expect(sources.find((s) => s.id === 'wikitree' && s.kind === 'automated')).toMatchObject({ status: 'empty' });
  }, 20_000);

  it('adds domain_search when a SearXNG backend is configured and filters off-domain rows', async () => {
    process.env['SEARXNG_URL'] = 'http://searxng.test';
    const token = await seedToken(['research']);
    const calls = stubFetch((url) => {
      if (url.startsWith('http://searxng.test/')) {
        return Response.json({ results: [
          { title: 'Thread', url: 'https://forum.vgd.ru/t/1', content: 'Nowak family' },
          { title: 'Off domain', url: 'https://example.test/', content: 'x' },
        ] });
      }
      return Response.json([{ searchResults: [] }]);
    });
    const { data } = await callTool(token, 'search_record_archives', { query: 'Nowak', providers: ['domain_search'] });
    const src = (data.sources as Source[]).find((s) => s.id === 'domain_search')!;
    expect(src).toMatchObject({ status: 'found', count: 1 });
    expect(data.results).toEqual([expect.objectContaining({ providerId: 'domain_search', url: 'https://forum.vgd.ru/t/1' })]);
    const q = new URL(calls[0]!.url).searchParams.get('q')!;
    expect(q).toContain('site:forum.vgd.ru');
  });

  it('says unavailable, not empty, when domain_search is requested without a backend', async () => {
    const token = await seedToken(['research']);
    stubFetch(() => Response.json({}));
    const { data } = await callTool(token, 'search_record_archives', { query: 'Nowak', providers: ['domain_search'] });
    expect((data.sources as Source[])[0]).toMatchObject({ id: 'domain_search', status: 'unavailable' });
  });
});
