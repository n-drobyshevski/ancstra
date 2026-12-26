import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql, eq } from 'drizzle-orm';
import { createTestCentralDb, type TestCentralDb } from '@ancstra/db/test-fixtures';
import * as centralSchema from '@ancstra/db/central-schema';
import { createFamilyDb } from '@ancstra/db';
import { runFamilySchemaDDL } from '@ancstra/db/turso';
import { appRouter } from '@/server/api/routers/_app';
import { createCallerFactory } from '@/server/api/trpc';
import type { BaseContext } from '@/server/api/init';
import type { Role } from '@ancstra/auth';

vi.mock('@/auth', () => ({ auth: vi.fn(async () => null) }));
vi.mock('next/cache', () => ({ updateTag: vi.fn(), cacheLife: vi.fn(), cacheTag: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('@ancstra/db', async (importOriginal) => {
  const original = await importOriginal<typeof import('@ancstra/db')>();
  return { ...original, ensureFamilySchema: vi.fn(async () => undefined) };
});
vi.setConfig({ testTimeout: 30_000 });

const createCaller = createCallerFactory(appRouter);
type FamilyDb = ReturnType<typeof createFamilyDb>;

let tmpDir: string;
let central: TestCentralDb;
let family: FamilyDb;

function ctxFor(role: Role) {
  const userId = `u-${role}`;
  return {
    session: { user: { id: userId } } as never,
    userId,
    familyId: 'f1',
    role,
    actualRole: role,
    dbFilename: 'fake.db',
    familyDb: family as never,
    centralDb: central as never,
  } as BaseContext;
}
const as = (role: Role) => createCaller(ctxFor(role));

async function person(id: string, places: Array<[string, string]> = [], living = 0) {
  const now = '2026-01-01T00:00:00.000Z';
  await family.run(sql`INSERT INTO persons (id, sex, is_living, created_at, updated_at) VALUES (${id}, 'U', ${living}, ${now}, ${now})`);
  for (const [type, place] of places) {
    await family.run(sql`INSERT INTO events (id, event_type, place_text, person_id, created_at, updated_at) VALUES (${crypto.randomUUID()}, ${type}, ${place}, ${id}, ${now}, ${now})`);
  }
}

beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-tg-'));
  const url = `file:${path.join(tmpDir, 'family.db')}`;
  await runFamilySchemaDDL(url);
  family = createFamilyDb(url);
  central = createTestCentralDb();
  const now = new Date().toISOString();
  await central.insert(centralSchema.users).values(
    (['owner', 'admin', 'editor', 'viewer'] as const).map((r) => ({ id: `u-${r}`, email: `${r}@x.com`, name: r, createdAt: now, updatedAt: now })),
  ).run();
  await central.insert(centralSchema.familyRegistry).values({ id: 'f1', name: 'Test', ownerId: 'u-owner', dbFilename: 'fake.db', createdAt: now, updatedAt: now }).run();
  await person('anna', [['birth', 'Northvale'], ['residence', 'Millbrook']]);
  await person('boris', [['death', 'Northvale']]);
  await person('clara', [['birth', 'Eastport']]);
  await person('dmitri', [['residence', 'Нижний Новгород']]);
});
afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

describe('treeGroups permissions', () => {
  it('viewer can list but not write', async () => {
    const editor = as('editor');
    const g = await editor.treeGroups.create({ name: 'North', color: 'sky', kind: 'manual' });
    await expect(as('viewer').treeGroups.list()).resolves.toHaveLength(1);
    await expect(as('viewer').treeGroups.placeOptions()).resolves.toBeDefined();
    await expect(as('viewer').treeGroups.create({ name: 'x', color: 'sky', kind: 'manual' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(as('viewer').treeGroups.update({ id: g.id, patch: { name: 'y' } })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(as('viewer').treeGroups.delete({ id: g.id })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(as('viewer').treeGroups.addMembers({ groupId: g.id, personIds: ['anna'] })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(as('viewer').treeGroups.removeMembers({ groupId: g.id, personIds: ['anna'] })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('editor, admin and owner can write', async () => {
    for (const role of ['editor', 'admin', 'owner'] as const) {
      await expect(as(role).treeGroups.create({ name: `g-${role}`, color: 'moss', kind: 'manual' })).resolves.toMatchObject({ name: `g-${role}` });
    }
  });
});

describe('treeGroups validation', () => {
  it('rejects empty and over-long names, bad colours, and kind/place mismatches', async () => {
    const c = as('editor');
    await expect(c.treeGroups.create({ name: '  ', color: 'sky', kind: 'manual' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(c.treeGroups.create({ name: 'x'.repeat(81), color: 'sky', kind: 'manual' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(c.treeGroups.create({ name: 'a', color: '#ff0000' as never, kind: 'manual' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(c.treeGroups.create({ name: 'a', color: 'sky', kind: 'place' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(c.treeGroups.create({ name: 'a', color: 'sky', kind: 'manual', placeQuery: 'x' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(c.treeGroups.create({ name: 'a', color: 'sky', kind: 'manual', personIds: ['nobody'] })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('unknown group → NOT_FOUND; unknown person → BAD_REQUEST; update to place needs text', async () => {
    const c = as('editor');
    await expect(c.treeGroups.update({ id: 'nope', patch: { name: 'a' } })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(c.treeGroups.delete({ id: 'nope' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const g = await c.treeGroups.create({ name: 'a', color: 'sky', kind: 'manual' });
    await expect(c.treeGroups.addMembers({ groupId: g.id, personIds: ['ghost'] })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(c.treeGroups.update({ id: g.id, patch: { kind: 'place' } })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});

describe('treeGroups behaviour', () => {
  it('manual group: add/remove members', async () => {
    const c = as('editor');
    const g = await c.treeGroups.create({ name: 'Cousins', color: 'rose', kind: 'manual', personIds: ['anna'] });
    expect(g.memberIds).toEqual(['anna']);
    const r = await c.treeGroups.addMembers({ groupId: g.id, personIds: ['anna', 'clara'] });
    expect(r.group.memberIds).toEqual(['anna', 'clara']);
    expect(r.added).toBe(1);
    const r2 = await c.treeGroups.removeMembers({ groupId: g.id, personIds: ['anna'] });
    expect(r2.group.memberIds).toEqual(['clara']);
  });

  it('place group resolves by any event place, remove writes exclude, add overrides it', async () => {
    const c = as('editor');
    const g = await c.treeGroups.create({ name: 'Northvale', color: 'teal', kind: 'place', placeQuery: 'northvale' });
    expect(g.memberIds).toEqual(['anna', 'boris']);
    const r = await c.treeGroups.removeMembers({ groupId: g.id, personIds: ['boris'] });
    expect(r.group.memberIds).toEqual(['anna']);
    const rows = await family.all<{ mode: string }>(sql`SELECT mode FROM tree_group_members WHERE group_id = ${g.id} AND person_id = 'boris'`);
    expect(rows).toEqual([{ mode: 'exclude' }]);
    const r2 = await c.treeGroups.addMembers({ groupId: g.id, personIds: ['boris', 'clara'] });
    expect(r2.group.memberIds).toEqual(['anna', 'boris', 'clara']);
  });

  it('Cyrillic place groups match case-insensitively', async () => {
    const c = as('editor');
    const g = await c.treeGroups.create({ name: 'НН', color: 'plum', kind: 'place', placeQuery: 'нижний' });
    expect(g.memberIds).toEqual(['dmitri']);
  });

  it('previewPlace counts matches; placeOptions lists distinct places', async () => {
    const c = as('viewer');
    const p = await c.treeGroups.previewPlace({ placeQuery: 'Northvale' });
    expect(p.count).toBe(2);
    expect(p.places).toEqual([{ place: 'Northvale', count: 2 }]);
    const opts = await c.treeGroups.placeOptions();
    expect(opts.find((o) => o.place === 'Northvale')?.count).toBe(2);
  });

  it('update changes fields; toggling visible keeps members; delete removes group and members', async () => {
    const c = as('editor');
    const g = await c.treeGroups.create({ name: 'A', color: 'sky', kind: 'manual', personIds: ['anna'] });
    const u = await c.treeGroups.update({ id: g.id, patch: { name: 'B', color: 'amber', visible: false } });
    expect(u).toMatchObject({ name: 'B', color: 'amber', visible: false, memberIds: ['anna'] });
    await c.treeGroups.delete({ id: g.id });
    expect(await c.treeGroups.list()).toEqual([]);
    expect(await family.all(sql`SELECT * FROM tree_group_members`)).toEqual([]);
  });

  it('soft-deleted people leave the member list', async () => {
    const c = as('editor');
    const g = await c.treeGroups.create({ name: 'A', color: 'sky', kind: 'manual', personIds: ['anna', 'clara'] });
    await family.run(sql`UPDATE persons SET deleted_at = '2026-02-01T00:00:00.000Z' WHERE id = 'anna'`);
    expect((await c.treeGroups.list())[0].memberIds).toEqual(['clara']);
    expect(g.id).toBeTruthy();
  });

  it('logs create/update/delete but not eye toggles', async () => {
    const c = as('editor');
    const g = await c.treeGroups.create({ name: 'A', color: 'sky', kind: 'manual' });
    await c.treeGroups.update({ id: g.id, patch: { visible: false } });
    await c.treeGroups.update({ id: g.id, patch: { name: 'B' } });
    await c.treeGroups.delete({ id: g.id });
    const feed = await central.select().from(centralSchema.activityFeed).where(eq(centralSchema.activityFeed.familyId, 'f1')).all();
    expect(feed.map((f) => f.action).sort()).toEqual(['tree_group_created', 'tree_group_deleted', 'tree_group_updated']);
  });
});

describe('a group called "Unconfirmed"', () => {
  const marked = async () => (await family.all<{ id: string }>(sql`SELECT id FROM persons WHERE unconfirmed = 1 ORDER BY id`)).map((r) => r.id);
  beforeEach(async () => {
    const { ensureFamilySchema } = await vi.importActual<typeof import('@ancstra/db')>('@ancstra/db');
    await ensureFamilySchema(family);
  });

  it('marks whoever is put into it, and confirms nobody on the way out', async () => {
    const c = as('editor');
    const g = await c.treeGroups.create({ name: 'Не подтверждено', color: 'amber', kind: 'manual', personIds: ['anna'] });
    expect(g.marked).toEqual(['anna']);
    const added = await c.treeGroups.addMembers({ groupId: g.id, personIds: ['anna', 'boris'] });
    expect(added.marked).toEqual(['boris']);
    expect(await marked()).toEqual(['anna', 'boris']);

    await c.treeGroups.removeMembers({ groupId: g.id, personIds: ['boris'] });
    await c.treeGroups.delete({ id: g.id });
    expect(await marked()).toEqual(['anna', 'boris']);
  });

  it('marks its members when an ordinary group gets that name, and not when its frame is hidden', async () => {
    const c = as('editor');
    const g = await c.treeGroups.create({ name: 'Northvale', color: 'sky', kind: 'manual', personIds: ['anna', 'clara'] });
    expect(g.marked).toEqual([]);
    expect((await c.treeGroups.update({ id: g.id, patch: { name: 'Unconfirmed' } })).marked).toEqual(['anna', 'clara']);

    await family.run(sql`UPDATE persons SET unconfirmed = 0 WHERE id = 'clara'`);
    expect((await c.treeGroups.update({ id: g.id, patch: { visible: false } })).marked).toEqual([]);
    expect(await marked()).toEqual(['anna']);
  });

  it('is left by someone who is confirmed, and rejoined on undo', async () => {
    const c = as('editor');
    const g = await c.treeGroups.create({ name: 'Unconfirmed', color: 'amber', kind: 'manual', personIds: ['anna', 'boris'] });
    const members = async () => (await c.treeGroups.list()).find((x) => x.id === g.id)!.memberIds.sort();
    await c.person.setUnconfirmed({ personIds: ['anna'], unconfirmed: false });
    expect(await members()).toEqual(['boris']);
    await c.person.setUnconfirmed({ personIds: ['anna'], unconfirmed: true });
    expect(await members()).toEqual(['anna', 'boris']);
  });
});
