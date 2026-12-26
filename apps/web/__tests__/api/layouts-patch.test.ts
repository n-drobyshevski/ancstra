// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';

vi.mock('@/lib/auth/api-guard', () => ({
  withAuth: vi.fn(),
  handleAuthError: (err: unknown) => { throw err; },
}));
vi.mock('next/cache', () => ({ revalidateTag: vi.fn() }));

import { revalidateTag } from 'next/cache';
import { createFamilyDb, ensureFamilySchema, type FamilyDatabase } from '@ancstra/db';
import { runFamilySchemaDDL } from '@ancstra/db/turso';
import { PATCH } from '@/app/api/layouts/[id]/route';
import { POST } from '@/app/api/layouts/route';
import { withAuth } from '@/lib/auth/api-guard';

// PATCH /api/layouts/[id] on libsql with the full family schema. Several people
// save the same layout, so a save must only touch what it names.

const NOW = '2026-01-01T00:00:00.000Z';
let dir: string;
let db: FamilyDatabase;

const patch = (id: string, body: unknown) =>
  PATCH(new Request(`http://t/api/layouts/${id}`, { method: 'PATCH', body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

const seed = (id: string, layoutData: unknown) =>
  db.run(sql`INSERT INTO tree_layouts (id, name, is_default, layout_data, created_at, updated_at)
    VALUES (${id}, 'Default', 1, ${JSON.stringify(layoutData)}, ${NOW}, ${NOW})`);

const stored = async (id: string) => {
  const [row] = await db.all<{ layout_data: string }>(sql`SELECT layout_data FROM tree_layouts WHERE id = ${id}`);
  return JSON.parse(row.layout_data);
};

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'ancstra-patch-layout-'));
  const url = `file:${path.join(dir, 'family.sqlite').replaceAll('\\', '/')}`;
  await runFamilySchemaDDL(url);
  db = createFamilyDb(url);
  await ensureFamilySchema(db);
  vi.mocked(withAuth).mockClear();
  vi.mocked(revalidateTag).mockClear();
  vi.mocked(withAuth).mockResolvedValue({ ctx: { userId: 'u1' }, familyDb: db, centralDb: {} } as never);
  await seed('l1', { positions: { a: { x: 1, y: 2 }, b: { x: 3, y: 4 } } });
});

afterEach(() => {
  (db as unknown as { $client: { close(): void } }).$client.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('PATCH /api/layouts/[id]', () => {
  it('keeps both moves when two people drag different cards at once', async () => {
    const [r1, r2] = await Promise.all([
      patch('l1', { positions: { a: { x: 100, y: 100 } } }),
      patch('l1', { positions: { b: { x: -200.5, y: 7 } } }),
    ]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    expect(await stored('l1')).toEqual({ positions: { a: { x: 100, y: 100 }, b: { x: -200.5, y: 7 } } });
  });

  it('asks for the edit permission and expires the cached layout at once', async () => {
    await patch('l1', { positions: { a: { x: 9, y: 9 } } });
    expect(vi.mocked(withAuth).mock.calls[0][0]).toBe('person:edit');
    expect(revalidateTag).toHaveBeenCalledWith('tree-layouts', { expire: 0 });
  });

  it('colours cards one by one, and takes a colour off', async () => {
    await Promise.all([patch('l1', { colors: { a: 'moss' } }), patch('l1', { colors: { b: 'sky' } })]);
    expect(await stored('l1')).toEqual({ positions: { a: { x: 1, y: 2 }, b: { x: 3, y: 4 } }, colors: { a: 'moss', b: 'sky' } });
    expect((await patch('l1', { colors: { a: null } })).status).toBe(200);
    expect((await stored('l1')).colors).toEqual({ b: 'sky' });
  });

  it('leaves the fan and the card size alone when a card is dragged', async () => {
    await seed('l2', { positions: { a: { x: 1, y: 2 } }, fan: { cx: 5, cy: 6 }, nodeStyle: 'compact' });
    await patch('l2', { positions: { a: { x: 8, y: 8 } } });
    expect(await stored('l2')).toEqual({ positions: { a: { x: 8, y: 8 } }, fan: { cx: 5, cy: 6 }, nodeStyle: 'compact' });
  });

  it('sets the fan and the card size, and removes the fan with null', async () => {
    await patch('l1', { fan: { cx: 1, cy: 2 }, nodeStyle: 'compact' });
    expect(await stored('l1')).toMatchObject({ fan: { cx: 1, cy: 2 }, nodeStyle: 'compact', positions: { a: { x: 1, y: 2 } } });
    await patch('l1', { fan: null, nodeStyle: 'wide' });
    expect(await stored('l1')).toEqual({ positions: { a: { x: 1, y: 2 }, b: { x: 3, y: 4 } }, nodeStyle: 'wide' });
  });

  it('mode "fill" adds missing people and never moves someone already placed', async () => {
    await patch('l1', { mode: 'fill', positions: { a: { x: 999, y: 999 }, c: { x: 5, y: 6 } } });
    expect(await stored('l1')).toEqual({ positions: { a: { x: 1, y: 2 }, b: { x: 3, y: 4 }, c: { x: 5, y: 6 } } });
  });

  it('upgrades a layout in the old flat format', async () => {
    await seed('old', { a: { x: 1, y: 2 }, b: { x: 3, y: 4 } });
    await patch('old', { positions: { b: { x: 30, y: 40 } } });
    expect(await stored('old')).toEqual({ positions: { a: { x: 1, y: 2 }, b: { x: 30, y: 40 } } });
  });

  it('bumps updated_at', async () => {
    await patch('l1', { positions: { a: { x: 9, y: 9 } } });
    const [row] = await db.all<{ updated_at: string }>(sql`SELECT updated_at FROM tree_layouts WHERE id = 'l1'`);
    expect(row.updated_at > NOW).toBe(true);
  });

  it('answers 404 for an unknown layout and 400 for a bad body', async () => {
    expect((await patch('nope', { positions: { a: { x: 1, y: 1 } } })).status).toBe(404);
    expect((await patch('l1', {})).status).toBe(400);
    expect((await patch('l1', { mode: 'fill' })).status).toBe(400);
    expect((await patch('l1', { positions: { a: { x: 'left', y: 1 } } })).status).toBe(400);
    expect((await patch('l1', { positions: { a: null } })).status).toBe(400);
    expect((await patch('l1', { nodeStyle: 'huge' })).status).toBe(400);
    expect((await patch('l1', { colors: { a: 'neon' } })).status).toBe(400);
    expect(await stored('l1')).toEqual({ positions: { a: { x: 1, y: 2 }, b: { x: 3, y: 4 } } });
  });
});

describe('POST /api/layouts', () => {
  const post = (body: unknown) => POST(new Request('http://t/api/layouts', { method: 'POST', body: JSON.stringify(body) }));
  const all = () => db.all<{ id: string; name: string; is_default: number }>(sql`SELECT id, name, is_default FROM tree_layouts ORDER BY name`);
  const first = (x: number) => ({ name: 'Default', layoutData: JSON.stringify({ positions: { a: { x, y: 0 } } }), isDefault: true, onlyFirst: true });

  it('two people opening an unarranged tree end up on the same layout', async () => {
    await db.run(sql`DELETE FROM tree_layouts`);
    const answers = await Promise.all([post(first(1)), post(first(2)), post(first(3))]);
    expect(answers.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    const ids = await Promise.all(answers.map(async (r) => ((await r.json()) as { id: string }).id));
    expect(new Set(ids).size).toBe(1);
    expect(await all()).toEqual([{ id: ids[0], name: 'Default', is_default: 1 }]);
  });

  it('a new default without onlyFirst still replaces the old one', async () => {
    expect((await post({ name: 'New', layoutData: '{}', isDefault: true })).status).toBe(201);
    expect((await all()).map((l) => [l.name, l.is_default])).toEqual([['Default', 0], ['New', 1]]);
  });
});
