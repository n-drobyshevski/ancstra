import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createTestCentralDb, type TestCentralDb } from '@ancstra/db/test-fixtures';
import { setLivingLimit } from '@ancstra/db';
import * as centralSchema from '@ancstra/db/central-schema';
import { eq } from 'drizzle-orm';
import { appRouter } from '@/server/api/routers/_app';
import { createCallerFactory } from '@/server/api/trpc';
import type { BaseContext } from '@/server/api/init';
import type { Role } from '@ancstra/auth';
import { subscribe } from '@/lib/live/bus';
import { isLiveEditingOn } from '@/lib/live/family-setting';

vi.mock('@/auth', () => ({ auth: vi.fn(async () => null) }));

vi.mock('next/cache', () => ({
  updateTag: vi.fn(),
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
  revalidateTag: vi.fn(),
}));

vi.mock('@ancstra/db', async (importOriginal) => {
  const original = await importOriginal<typeof import('@ancstra/db')>();
  return {
    ...original,
    ensureFamilySchema: vi.fn(async () => undefined),
    // What it does to the tree is tested in @ancstra/db.
    setLivingLimit: vi.fn(async () => 0),
  };
});

const createCaller = createCallerFactory(appRouter);

function makeCtx(
  db: TestCentralDb,
  overrides: Partial<BaseContext> = {},
): BaseContext {
  const base = {
    session: { user: { id: overrides.userId ?? 'u-owner' } } as never,
    userId: overrides.userId ?? 'u-owner',
    familyId: 'f1',
    role: 'owner' as Role,
    dbFilename: 'fake.db',
    familyDb: {} as never,
    centralDb: db as never,
    ...overrides,
  };
  // Tests don't exercise the lens; mirror effective role into actualRole.
  return { ...base, actualRole: base.role };
}

async function seedFamily(db: TestCentralDb) {
  const now = new Date().toISOString();
  await db.insert(centralSchema.users).values([
    { id: 'u-owner', email: 'o@x.com', name: 'Owner',  createdAt: now, updatedAt: now },
    { id: 'u-admin', email: 'a@x.com', name: 'Admin',  createdAt: now, updatedAt: now },
    { id: 'u-editor', email: 'e@x.com', name: 'Editor', createdAt: now, updatedAt: now },
  ]).run();

  await db.insert(centralSchema.familyRegistry).values({
    id: 'f1',
    name: 'Test Family',
    ownerId: 'u-owner',
    dbFilename: 'fake.db',
    moderationEnabled: 0,
    maxMembers: 50,
    monthlyAiBudgetUsd: 10,
    createdAt: now,
    updatedAt: now,
  }).run();

  await db.insert(centralSchema.familyMembers).values([
    { id: 'm-owner',  familyId: 'f1', userId: 'u-owner',  role: 'owner',  joinedAt: now, isActive: 1 },
    { id: 'm-admin',  familyId: 'f1', userId: 'u-admin',  role: 'admin',  joinedAt: now, isActive: 1 },
    { id: 'm-editor', familyId: 'f1', userId: 'u-editor', role: 'editor', joinedAt: now, isActive: 1 },
  ]).run();
}

describe('family.getSettings', () => {
  let db: TestCentralDb;

  beforeEach(async () => {
    db = createTestCentralDb();
    await seedFamily(db);
  });

  it('owner can read settings', async () => {
    const caller = createCaller(makeCtx(db, { userId: 'u-owner', role: 'owner' }));
    const settings = await caller.family.getSettings();
    expect(settings.name).toBe('Test Family');
    expect(settings.ownerId).toBe('u-owner');
    expect(settings.moderationEnabled).toBe(false);
    expect(settings.maxMembers).toBe(50);
  });

  it('admin can read settings', async () => {
    const caller = createCaller(makeCtx(db, { userId: 'u-admin', role: 'admin' }));
    const settings = await caller.family.getSettings();
    expect(settings.name).toBe('Test Family');
  });

  it('editor cannot read settings (FORBIDDEN — needs members:manage)', async () => {
    const caller = createCaller(makeCtx(db, { userId: 'u-editor', role: 'editor' }));
    await expect(caller.family.getSettings()).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});

describe('family.updateSettings', () => {
  let db: TestCentralDb;

  beforeEach(async () => {
    db = createTestCentralDb();
    await seedFamily(db);
  });

  it('owner updates name and writes activity_feed entry', async () => {
    const caller = createCaller(makeCtx(db, { userId: 'u-owner', role: 'owner' }));
    const result = await caller.family.updateSettings({ name: 'Renamed Family' });
    expect(result.changed).toEqual(['name']);
    expect(result.row.name).toBe('Renamed Family');

    const feed = await db.select().from(centralSchema.activityFeed)
      .where(eq(centralSchema.activityFeed.familyId, 'f1')).all();
    expect(feed).toHaveLength(1);
    expect(feed[0].action).toBe('family_settings_updated');
    expect(feed[0].userId).toBe('u-owner');
    expect(feed[0].summary).toBe('Updated family name');
  });

  it('owner updates multiple fields with combined summary', async () => {
    const caller = createCaller(makeCtx(db, { userId: 'u-owner', role: 'owner' }));
    const result = await caller.family.updateSettings({
      maxMembers: 100,
      monthlyAiBudgetUsd: 25,
    });
    expect(result.changed.sort()).toEqual(['maxMembers', 'monthlyAiBudgetUsd']);

    const feed = await db.select().from(centralSchema.activityFeed)
      .where(eq(centralSchema.activityFeed.familyId, 'f1')).all();
    expect(feed[0].summary).toMatch(/member limit/);
    expect(feed[0].summary).toMatch(/AI budget/);
  });

  it('no-op patch does not write activity_feed', async () => {
    const caller = createCaller(makeCtx(db, { userId: 'u-owner', role: 'owner' }));
    const result = await caller.family.updateSettings({ name: 'Test Family' });
    expect(result.changed).toEqual([]);

    const feed = await db.select().from(centralSchema.activityFeed)
      .where(eq(centralSchema.activityFeed.familyId, 'f1')).all();
    expect(feed).toHaveLength(0);
  });

  it('admin cannot update settings (FORBIDDEN — owner-only)', async () => {
    const caller = createCaller(makeCtx(db, { userId: 'u-admin', role: 'admin' }));
    await expect(
      caller.family.updateSettings({ name: 'Hijacked' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('rejects empty name', async () => {
    const caller = createCaller(makeCtx(db, { userId: 'u-owner', role: 'owner' }));
    await expect(
      caller.family.updateSettings({ name: '   ' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  describe('livingThresholdYears', () => {
    it('owner updates threshold and gets it back via getSettings', async () => {
      const caller = createCaller(makeCtx(db, { userId: 'u-owner', role: 'owner' }));
      const result = await caller.family.updateSettings({ livingThresholdYears: 75 });
      expect(result.changed).toEqual(['livingThresholdYears']);

      const settings = await caller.family.getSettings();
      expect(settings.livingThresholdYears).toBe(75);
      // The tree itself keeps who is past the limit, so it hears about it.
      expect(vi.mocked(setLivingLimit)).toHaveBeenCalledWith(expect.anything(), 75);
    });
    it('leaves the tree alone when another setting changes', async () => {
      vi.mocked(setLivingLimit).mockClear();
      await createCaller(makeCtx(db, { userId: 'u-owner', role: 'owner' })).family.updateSettings({ moderationEnabled: true });
      expect(vi.mocked(setLivingLimit)).not.toHaveBeenCalled();
    });
    it('admin cannot update threshold (FORBIDDEN)', async () => {
      const caller = createCaller(makeCtx(db, { userId: 'u-admin', role: 'admin' }));
      await expect(
        caller.family.updateSettings({ livingThresholdYears: 75 }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });
    it('rejects threshold below 50', async () => {
      const caller = createCaller(makeCtx(db, { userId: 'u-owner', role: 'owner' }));
      await expect(
        caller.family.updateSettings({ livingThresholdYears: 49 }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });
    it('rejects threshold above 150', async () => {
      const caller = createCaller(makeCtx(db, { userId: 'u-owner', role: 'owner' }));
      await expect(
        caller.family.updateSettings({ livingThresholdYears: 151 }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    });
    it('accepts boundaries 50 and 150', async () => {
      const caller = createCaller(makeCtx(db, { userId: 'u-owner', role: 'owner' }));
      await caller.family.updateSettings({ livingThresholdYears: 50 });
      const a = await caller.family.getSettings();
      expect(a.livingThresholdYears).toBe(50);
      await caller.family.updateSettings({ livingThresholdYears: 150 });
      const b = await caller.family.getSettings();
      expect(b.livingThresholdYears).toBe(150);
    });
    it('cross-family isolation: f1 threshold change does not leak to other families', async () => {
      const now = new Date().toISOString();
      // Add a second family + owner.
      await db.insert(centralSchema.users).values({
        id: 'u-owner-2', email: 'o2@x.com', name: 'Owner 2', createdAt: now, updatedAt: now,
      }).run();
      await db.insert(centralSchema.familyRegistry).values({
        id: 'f2', name: 'Other Family', ownerId: 'u-owner-2', dbFilename: 'f2.db',
        createdAt: now, updatedAt: now,
      }).run();
      await db.insert(centralSchema.familyMembers).values({
        id: 'm-o2', familyId: 'f2', userId: 'u-owner-2', role: 'owner', joinedAt: now, isActive: 1,
      }).run();

      // Update threshold on f1 only.
      const f1Caller = createCaller(makeCtx(db, { userId: 'u-owner', role: 'owner', familyId: 'f1' }));
      await f1Caller.family.updateSettings({ livingThresholdYears: 75 });

      // f2's threshold remains the default.
      const f2Caller = createCaller(makeCtx(db, { userId: 'u-owner-2', role: 'owner', familyId: 'f2' }));
      const f2Settings = await f2Caller.family.getSettings();
      expect(f2Settings.livingThresholdYears).toBe(100);

      // f1 reflects the new value.
      const f1Settings = await f1Caller.family.getSettings();
      expect(f1Settings.livingThresholdYears).toBe(75);
    });
  });
});

describe('family.delete', () => {
  let db: TestCentralDb;

  beforeEach(async () => {
    db = createTestCentralDb();
    await seedFamily(db);
  });

  it('owner deletes with matching confirmation', async () => {
    const caller = createCaller(makeCtx(db, { userId: 'u-owner', role: 'owner' }));
    const result = await caller.family.delete({ confirmName: 'Test Family' });
    expect(result.deleted).toBe(true);

    const stillThere = await db.select().from(centralSchema.familyRegistry)
      .where(eq(centralSchema.familyRegistry.id, 'f1')).get();
    expect(stillThere).toBeUndefined();
  });

  it('owner with mismatched confirmation gets BAD_REQUEST', async () => {
    const caller = createCaller(makeCtx(db, { userId: 'u-owner', role: 'owner' }));
    await expect(
      caller.family.delete({ confirmName: 'Wrong' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    const stillThere = await db.select().from(centralSchema.familyRegistry)
      .where(eq(centralSchema.familyRegistry.id, 'f1')).get();
    expect(stillThere).toBeDefined();
  });

  it('admin cannot delete (FORBIDDEN — settings:manage gate)', async () => {
    const caller = createCaller(makeCtx(db, { userId: 'u-admin', role: 'admin' }));
    await expect(
      caller.family.delete({ confirmName: 'Test Family' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('family.setLiveEditing', () => {
  let db: TestCentralDb;

  beforeEach(async () => {
    db = createTestCentralDb();
    await seedFamily(db);
  });

  const setAs = (role: Role, on: boolean) =>
    createCaller(makeCtx(db, { userId: `u-${role}`, role })).family.setLiveEditing({ on });
  const isOn = () => isLiveEditingOn(db as never, 'f1');
  const feed = async () => (await db.select().from(centralSchema.activityFeed).all()).map((a) => a.summary);

  it('is off for a new family; the owner and admins switch it for everyone', async () => {
    expect(await isOn()).toBe(false);
    await setAs('owner', true);
    expect(await isOn()).toBe(true);
    await setAs('admin', false);
    expect(await isOn()).toBe(false);
    expect(await feed()).toEqual(['Turned live editing on', 'Turned live editing off']);
  });

  it('is not for editors', async () => {
    await expect(setAs('editor', true)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await isOn()).toBe(false);
  });

  it('ends open streams only when it goes from on to off', async () => {
    const close = vi.fn();
    const unsubscribe = subscribe('f1', { receive: () => {}, close });
    await setAs('owner', false);
    await setAs('owner', true);
    expect(close).not.toHaveBeenCalled();
    await setAs('owner', false);
    expect(close).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
});
