import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { sql } from 'drizzle-orm';
import { createTestCentralDb, type TestCentralDb } from '@ancstra/db/test-fixtures';
import * as centralSchema from '@ancstra/db/central-schema';
import { createFamilyDb } from '@ancstra/db';
import { runFamilySchemaDDL } from '@ancstra/db/turso';
import { requirePermission, type Permission, type Role } from '@ancstra/auth';
import type { BaseContext } from '@/server/api/init';
import { subscribe } from '@/lib/live/bus';

/** Photos end to end below HTTP: the upload route, the image route and the tRPC router on one real database. */
vi.mock('@/auth', () => ({ auth: vi.fn(async () => null) }));
vi.mock('next/cache', () => ({ updateTag: vi.fn(), cacheLife: vi.fn(), cacheTag: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('@ancstra/db', async (orig) => ({
  ...(await orig<typeof import('@ancstra/db')>()),
  ensureFamilySchema: vi.fn(async () => undefined),
}));
let role: Role = 'owner';
vi.mock('@/lib/auth/api-guard', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth/api-guard')>()),
  withAuth: async (permission: Permission) => {
    requirePermission(role, permission);
    return { ctx: { userId: `u-${role}`, familyId: 'f1', role, dbFilename: 'fake.db' }, familyDb: family, centralDb: central };
  },
}));
vi.setConfig({ testTimeout: 30_000 });

const { POST } = await import('@/app/api/persons/[id]/photos/route');
const { GET } = await import('@/app/api/photos/[id]/route');
const { appRouter } = await import('@/server/api/routers/_app');
const { createCallerFactory } = await import('@/server/api/trpc');

let tmpDir: string;
let central: TestCentralDb;
let family: ReturnType<typeof createFamilyDb>;
const NOW = '2026-01-01T00:00:00.000Z';

const as = (r: Role) =>
  createCallerFactory(appRouter)({
    session: { user: { id: `u-${r}` } } as never,
    userId: `u-${r}`, familyId: 'f1', role: r, actualRole: r, dbFilename: 'fake.db',
    familyDb: family as never, centralDb: central as never,
  } as BaseContext).photos;

const image = (width = 60, height = 40, colour = 'navy') =>
  sharp({ create: { width, height, channels: 3, background: colour } });

async function upload(personId: string, bytes: Buffer, name = 'photo.jpg', asRole: Role = 'owner') {
  role = asRole;
  const form = new FormData();
  form.set('file', new File([new Uint8Array(bytes)], name));
  const res = await POST(new Request('http://x/api', { method: 'POST', body: form }), { params: Promise.resolve({ id: personId }) });
  return { status: res.status, body: await res.json() };
}
async function fetchImage(photoId: string, size: 'thumb' | 'full', asRole: Role = 'owner') {
  role = asRole;
  return GET(new Request(`http://x/api/photos/${photoId}?size=${size}`), { params: Promise.resolve({ id: photoId }) });
}
const count = async (table: string) => (await family.all<{ n: number }>(sql.raw(`SELECT COUNT(*) AS n FROM ${table}`)))[0].n;

beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancstra-photos-'));
  const url = `file:${path.join(tmpDir, 'family.db')}`;
  await runFamilySchemaDDL(url);
  family = createFamilyDb(url);
  central = createTestCentralDb();
  await central.insert(centralSchema.users).values(
    (['owner', 'admin', 'editor', 'viewer'] as const).map((r) => ({ id: `u-${r}`, email: `${r}@x.com`, name: r, createdAt: NOW, updatedAt: NOW })),
  ).run();
  await central.insert(centralSchema.familyRegistry).values({ id: 'f1', name: 'Test', ownerId: 'u-owner', dbFilename: 'fake.db', createdAt: NOW, updatedAt: NOW }).run();
  for (const [id, living] of [['dead', 0], ['alive', 1]] as const) {
    await family.run(sql`INSERT INTO persons (id, sex, is_living, created_at, updated_at) VALUES (${id}, 'U', ${living}, ${NOW}, ${NOW})`);
    await family.run(sql`INSERT INTO person_names (id, person_id, given_name, surname, is_primary, created_at) VALUES (${`n-${id}`}, ${id}, 'Anna', ${id}, 1, ${NOW})`);
  }
});
afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

describe('uploading', () => {
  it('stores a photo that can be listed and served in both sizes', async () => {
    const { status, body } = await upload('dead', await image(3000, 1500).jpeg().toBuffer());
    expect(status).toBe(201);
    expect(await as('owner').list({ personId: 'dead' })).toEqual([{ id: body.id, width: 2048, height: 1024, caption: null, createdAt: body.createdAt }]);

    const full = await fetchImage(body.id, 'full');
    expect(full.headers.get('content-type')).toBe('image/webp');
    expect(full.headers.get('cache-control')).toContain('private');
    expect(await sharp(Buffer.from(await full.arrayBuffer())).metadata()).toMatchObject({ format: 'webp', width: 2048, height: 1024 });
    const thumb = await fetchImage(body.id, 'thumb');
    expect(await sharp(Buffer.from(await thumb.arrayBuffer())).metadata()).toMatchObject({ width: 320, height: 320 });
  });

  it('turns the picture upright and drops its metadata, location included', async () => {
    const jpeg = await image(60, 40)
      .withMetadata({ orientation: 6 })
      .withExifMerge({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '52/1 26/1 0/1' } })
      .jpeg()
      .toBuffer();
    expect((await sharp(jpeg).metadata()).exif).toBeDefined();

    const { body } = await upload('dead', jpeg);
    expect(body).toMatchObject({ width: 40, height: 60 });
    const stored = await sharp(Buffer.from(await (await fetchImage(body.id, 'full')).arrayBuffer())).metadata();
    expect(stored.exif).toBeUndefined();
    expect(stored.orientation).toBeUndefined();
  });

  it('accepts PNG, WebP and TIFF, and goes by the bytes, not the name', async () => {
    for (const format of ['png', 'webp', 'tiff'] as const) {
      expect((await upload('dead', await image().toFormat(format).toBuffer(), 'scan.bin')).status, format).toBe(201);
    }
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>');
    for (const bytes of [svg, Buffer.from('%PDF-1.7 not a photo')]) {
      expect(await upload('dead', bytes, 'photo.jpg')).toMatchObject({ status: 415, body: { code: 'unreadable' } });
    }
    expect(await count('media')).toBe(3);
  });

  it('refuses a file over the limit, an unknown person and a deleted one', async () => {
    expect(await upload('dead', Buffer.alloc(4 * 1024 * 1024 + 1))).toMatchObject({ status: 413, body: { code: 'too_large' } });
    const jpeg = await image().jpeg().toBuffer();
    expect((await upload('nobody', jpeg)).status).toBe(404);
    await family.run(sql`UPDATE persons SET deleted_at = ${NOW} WHERE id = 'dead'`);
    expect((await upload('dead', jpeg)).status).toBe(404);
    expect(await count('media')).toBe(0);
  });
});

describe('who can do what', () => {
  it('editors add and arrange photos, only owners and admins delete them, viewers only look', async () => {
    const jpeg = await image().jpeg().toBuffer();
    expect((await upload('dead', jpeg, 'a.jpg', 'viewer')).status).toBe(403);
    const { status, body } = await upload('dead', jpeg, 'a.jpg', 'editor');
    expect(status).toBe(201);

    await as('editor').setCaption({ photoId: body.id, caption: ' On the porch ' });
    expect((await as('viewer').list({ personId: 'dead' }))[0].caption).toBe('On the porch');
    await expect(as('viewer').setCaption({ photoId: body.id, caption: 'x' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(as('viewer').setPortrait({ personId: 'dead', photoId: body.id })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(as('editor').delete({ photoId: body.id })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await as('admin').delete({ photoId: body.id });
    for (const table of ['media', 'media_files', 'media_persons']) expect(await count(table), table).toBe(0);
    expect((await fetchImage(body.id, 'full')).status).toBe(404);
  });

  it('hides photos of living people from viewers, in the list and at the image address', async () => {
    const jpeg = await image().jpeg().toBuffer();
    const { body } = await upload('alive', jpeg);
    expect(await as('editor').list({ personId: 'alive' })).toHaveLength(1);
    expect((await fetchImage(body.id, 'thumb', 'editor')).status).toBe(200);
    expect(await as('viewer').list({ personId: 'alive' })).toEqual([]);
    expect(await as('editor').portraits()).toEqual({ alive: body.id });
    expect(await as('viewer').portraits()).toEqual({});
    for (const size of ['thumb', 'full'] as const) expect((await fetchImage(body.id, size, 'viewer')).status).toBe(404);

    // Born beyond the family's threshold: no longer presumed living.
    await family.run(sql`INSERT INTO events (id, event_type, date_original, date_sort, person_id, created_at, updated_at) VALUES ('b', 'birth', '1850', 18500000, 'alive', ${NOW}, ${NOW})`);
    expect(await as('viewer').list({ personId: 'alive' })).toHaveLength(1);
    expect((await fetchImage(body.id, 'full', 'viewer')).status).toBe(200);
  });

  it('hides a shared photo from viewers when anyone in it is living', async () => {
    const { body } = await upload('dead', await image().jpeg().toBuffer());
    expect(await as('viewer').list({ personId: 'dead' })).toHaveLength(1);
    await family.run(sql`INSERT INTO media_persons (media_id, person_id) VALUES (${body.id}, 'alive')`);
    expect(await as('viewer').list({ personId: 'dead' })).toEqual([]);
    expect(await as('viewer').portraits()).toEqual({});
    expect((await fetchImage(body.id, 'full', 'viewer')).status).toBe(404);

    // The next photo, of this person alone, stands in for the hidden one.
    const alone = (await upload('dead', await image(60, 40, 'olive').jpeg().toBuffer())).body;
    expect(await as('viewer').portraits()).toEqual({ dead: alone.id });
    expect(await as('owner').portraits()).toEqual({ dead: body.id, alive: body.id });
  });

  it('stops serving the photos of a deleted person', async () => {
    const { body } = await upload('dead', await image().jpeg().toBuffer());
    await family.run(sql`UPDATE persons SET deleted_at = ${NOW} WHERE id = 'dead'`);
    expect(await as('owner').list({ personId: 'dead' })).toEqual([]);
    expect(await as('owner').portraits()).toEqual({});
    expect((await fetchImage(body.id, 'full')).status).toBe(404);
  });
});

describe('the main photo', () => {
  it('is the oldest until another is chosen, and again once that one is deleted', async () => {
    const ids: string[] = [];
    for (const [i, colour] of ['red', 'green', 'blue'].entries()) {
      const { body } = await upload('dead', await image(60, 40, colour).jpeg().toBuffer());
      await family.run(sql`UPDATE media SET created_at = ${`2026-01-0${i + 1}`} WHERE id = ${body.id}`);
      ids.push(body.id);
    }
    const order = async () => {
      const list = await as('owner').list({ personId: 'dead' });
      // What lists and the tree show is always the first of these.
      expect(await as('owner').portraits()).toEqual({ dead: list[0].id });
      return list.map((p) => ids.indexOf(p.id));
    };
    expect(await order()).toEqual([0, 1, 2]);
    await as('owner').setPortrait({ personId: 'dead', photoId: ids[1] });
    await as('owner').setPortrait({ personId: 'dead', photoId: ids[2] });
    expect(await order()).toEqual([2, 0, 1]);
    await as('owner').delete({ photoId: ids[2] });
    expect(await order()).toEqual([0, 1]);
  });

  it('has to be a photo of that person', async () => {
    const { body } = await upload('dead', await image().jpeg().toBuffer());
    await expect(as('owner').setPortrait({ personId: 'alive', photoId: body.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

it('adding and deleting are in the activity feed, tied to the person so living people are redacted', async () => {
  const { body } = await upload('alive', await image().jpeg().toBuffer());
  await as('owner').delete({ photoId: body.id });
  const feed = await central.select().from(centralSchema.activityFeed).all();
  expect(feed.map((f) => [f.action, f.entityId, f.summary])).toEqual([
    ['media_uploaded', 'alive', 'Added a photo of Anna alive'],
    ['media_deleted', 'alive', 'Deleted a photo of Anna alive'],
  ]);
});

it('every change to a photo is announced to the family’s open trees', async () => {
  const heard = vi.fn();
  const stop = subscribe('f1', { receive: ({ change }) => heard(change.kind), close: () => {} });
  try {
    const { body } = await upload('dead', await image().jpeg().toBuffer());
    expect(heard).toHaveBeenCalledTimes(1);
    await as('owner').setPortrait({ personId: 'dead', photoId: body.id });
    await as('owner').setCaption({ photoId: body.id, caption: 'Minsk' });
    await as('owner').delete({ photoId: body.id });
    expect(heard.mock.calls).toEqual([['photos'], ['photos'], ['photos'], ['photos']]);
  } finally {
    stop();
  }
});
