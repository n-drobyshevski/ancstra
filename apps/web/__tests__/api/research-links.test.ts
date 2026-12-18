import { describe, it, expect, vi, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';

vi.mock('@/lib/auth/context', () => ({ requireAuthContext: vi.fn() }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('next/cache', () => ({ revalidateTag: vi.fn() }));

let testDb: ReturnType<typeof drizzle>;
vi.mock('@ancstra/db', async () => {
  const actual = await vi.importActual<typeof import('@ancstra/db')>('@ancstra/db');
  return {
    ...actual,
    createFamilyDb: vi.fn(() => testDb),
    createCentralDb: vi.fn(() => ({})),
    ensureFamilySchema: vi.fn(async () => {}),
  };
});

import { GET, POST } from '@/app/api/research/links/route';
import { PATCH, DELETE } from '@/app/api/research/links/[id]/route';
import { PUT as PUT_PIN } from '@/app/api/research/links/pins/route';
import { requireAuthContext } from '@/lib/auth/context';

let currentUser = 'u1';
function ctxFor(role: 'owner' | 'admin' | 'editor' | 'viewer') {
  return { userId: currentUser, familyId: 'f1', role, actualRole: role, dbFilename: 'fam.db' };
}
function asRole(role: 'owner' | 'admin' | 'editor' | 'viewer') {
  vi.mocked(requireAuthContext).mockResolvedValue(ctxFor(role) as never);
}
function req(method: string, body?: unknown) {
  return new Request('http://localhost/api/research/links', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });

const valid = {
  name: 'Geneteka',
  urlTemplate: 'https://example.com/search?name={fullName}&y={birthYear}',
  region: 'pl',
  category: 'vital',
};

beforeEach(() => {
  const sqlite = new Database(':memory:');
  sqlite.exec(`CREATE TABLE research_links (
    id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, url_template TEXT NOT NULL,
    region TEXT NOT NULL DEFAULT 'web', category TEXT NOT NULL DEFAULT 'web', notes TEXT,
    created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE research_link_pins (user_id TEXT NOT NULL, link_key TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (user_id, link_key));`);
  testDb = drizzle(sqlite);
  currentUser = 'u1'; asRole('editor');
  asRole('editor');
});

describe('/api/research/links', () => {
  it('POST creates a link as editor, GET lists it', async () => {
    const res = await POST(req('POST', valid));
    expect(res.status).toBe(201);
    const created = await res.json();
    expect(created).toMatchObject({ name: 'Geneteka', createdBy: 'u1' });

    const list = await (await GET(req('GET'))).json();
    expect(list.links).toHaveLength(1);
    expect(list.canEdit).toBe(true);
  });

  it('GET works for viewers and reports canEdit=false', async () => {
    asRole('viewer');
    const res = await GET(req('GET'));
    expect(res.status).toBe(200);
    expect((await res.json()).canEdit).toBe(false);
  });

  it('POST is forbidden for viewers', async () => {
    asRole('viewer');
    expect((await POST(req('POST', valid))).status).toBe(403);
  });

  it('POST rejects javascript: URLs, unknown placeholders and empty names', async () => {
    for (const bad of [
      { ...valid, urlTemplate: 'javascript:alert(1)' },
      { ...valid, urlTemplate: 'https://x.com/?q={nope}' },
      { ...valid, name: '  ' },
      { ...valid, region: 'mars' },
    ]) {
      expect((await POST(req('POST', bad))).status).toBe(400);
    }
  });

  it('PATCH updates, validates and 404s', async () => {
    const created = await (await POST(req('POST', valid))).json();

    const ok = await PATCH(req('PATCH', { name: 'Geneteka 2', notes: 'hi' }), idParams(created.id));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ name: 'Geneteka 2', notes: 'hi' });

    const bad = await PATCH(req('PATCH', { urlTemplate: 'ftp://x' }), idParams(created.id));
    expect(bad.status).toBe(400);

    const missing = await PATCH(req('PATCH', { name: 'x' }), idParams('nope'));
    expect(missing.status).toBe(404);
  });

  it('PATCH/DELETE are forbidden for viewers', async () => {
    const created = await (await POST(req('POST', valid))).json();
    asRole('viewer');
    expect((await PATCH(req('PATCH', { name: 'x' }), idParams(created.id))).status).toBe(403);
    expect((await DELETE(req('DELETE'), idParams(created.id))).status).toBe(403);
  });

  it('DELETE removes the link and 404s afterwards', async () => {
    const created = await (await POST(req('POST', valid))).json();
    expect((await DELETE(req('DELETE'), idParams(created.id))).status).toBe(200);
    expect((await DELETE(req('DELETE'), idParams(created.id))).status).toBe(404);
    expect((await (await GET(req('GET'))).json()).links).toHaveLength(0);
  });
});

describe('/api/research/links/pins', () => {
  const pin = (key: string, pinned: boolean) => PUT_PIN(req('PUT', { key, pinned }));
  const pinsOf = async () => (await (await GET(req('GET'))).json()).pins as string[];

  it('viewers can pin and unpin; GET returns their pins', async () => {
    asRole('viewer');
    expect((await pin('builtin:google', true)).status).toBe(200);
    expect(await pinsOf()).toEqual(['builtin:google']);
    expect((await pin('builtin:google', false)).status).toBe(200);
    expect(await pinsOf()).toEqual([]);
  });

  it('is idempotent', async () => {
    expect((await pin('builtin:bing', true)).status).toBe(200);
    expect((await pin('builtin:bing', true)).status).toBe(200);
    expect(await pinsOf()).toEqual(['builtin:bing']);
    expect((await pin('builtin:bing', false)).status).toBe(200);
    expect((await pin('builtin:bing', false)).status).toBe(200);
    expect(await pinsOf()).toEqual([]);
  });

  it('keeps pins per user', async () => {
    currentUser = 'u1'; asRole('editor');
    await pin('builtin:google', true);
    currentUser = 'u2'; asRole('editor');
    expect(await pinsOf()).toEqual([]);
    await pin('builtin:bing', true);
    expect(await pinsOf()).toEqual(['builtin:bing']);
    currentUser = 'u1'; asRole('editor');
    expect(await pinsOf()).toEqual(['builtin:google']);
  });

  it('rejects malformed keys and bodies', async () => {
    for (const body of [
      { key: 'evil:x', pinned: true },
      { key: 'builtin:', pinned: true },
      { key: 'builtin:a b', pinned: true },
      { key: 'builtin:' + 'x'.repeat(101), pinned: true },
      { key: 'builtin:ok', pinned: 'yes' },
      {},
    ]) {
      expect((await PUT_PIN(req('PUT', body))).status).toBe(400);
    }
  });

  it("deleting a custom link removes everyone's pins for it", async () => {
    const created = await (await POST(req('POST', valid))).json();
    const key = `custom:${created.id}`;
    currentUser = 'u1'; asRole('editor');
    await pin(key, true);
    await pin('builtin:google', true);
    currentUser = 'u2'; asRole('editor');
    await pin(key, true);
    currentUser = 'u1'; asRole('editor');
    expect((await DELETE(req('DELETE'), idParams(created.id))).status).toBe(200);
    expect(await pinsOf()).toEqual(['builtin:google']);
    currentUser = 'u2'; asRole('editor');
    expect(await pinsOf()).toEqual([]);
  });
});
