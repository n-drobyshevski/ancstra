import { describe, it, expect, vi, beforeEach } from 'vitest';
import { appRouter } from '@/server/api/routers/_app';
import { createCallerFactory } from '@/server/api/trpc';
import type { BaseContext } from '@/server/api/init';

const { setUnconfirmed, ruleOutPeople, bringBackPeople } = vi.hoisted(() => ({
  setUnconfirmed: vi.fn(async (_db: unknown, ids: string[]) => ids),
  ruleOutPeople: vi.fn(async (_db: unknown, i: { personIds: string[] }) => ({ changed: i.personIds, proposals: ['fs1'] })),
  bringBackPeople: vi.fn(async (_db: unknown, i: { personIds: string[] }) => ({ changed: i.personIds, proposals: [], lost: 2 })),
}));
vi.mock('@/lib/persons/rule-out', () => ({ ruleOutPeople, bringBackPeople }));
vi.mock('@ancstra/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ancstra/auth')>()),
  logActivity: vi.fn(async () => undefined),
}));
vi.mock('@/server/api/routers/person/_logic', () => ({
  insertRelatedPerson: vi.fn(async () => 'new-person-id'),
}));

vi.mock('@/auth', () => ({
  auth: vi.fn(async () => null),
}));

vi.mock('next/cache', () => ({ revalidateTag: vi.fn() }));

vi.mock('@ancstra/db', async (importOriginal) => {
  const original = await importOriginal<typeof import('@ancstra/db')>();
  return {
    ...original,
    createCentralDb: vi.fn(() => ({} as never)),
    createFamilyDb: vi.fn(() => ({} as never)),
    ensureFamilySchema: vi.fn(async () => undefined),
    setUnconfirmed,
    withFamilyTransaction: (db: unknown, fn: (tx: unknown) => unknown) => fn(db),
  };
});

vi.mock('@/lib/cache/person', () => ({
  getCachedPersonDetail: vi.fn(async () => ({
    id: 'p1',
    givenName: 'Alice',
    surname: 'Smith',
    sex: 'F',
    isLiving: false,
    privacyLevel: 'public',
    birthDate: null,
    deathDate: null,
    birthPlace: null,
    deathPlace: null,
    prefix: null,
    suffix: null,
    notes: null,
    createdAt: '2026-04-28T00:00:00Z',
    updatedAt: '2026-04-28T00:00:00Z',
    spouses: [],
    parents: [],
    children: [],
    siblings: [],
    events: [],
  })),
  getCachedCitationCount: vi.fn(async () => 3),
}));

const createCaller = createCallerFactory(appRouter);

function makeCtx(overrides: Partial<BaseContext> = {}): BaseContext {
  const base = {
    session: null,
    userId: null,
    familyId: null,
    role: null,
    dbFilename: null,
    familyDb: null,
    // person.createRelated reads family.defaultPrivacyLevel via centralDb;
    // stub returns undefined so the procedure falls back to 'private'.
    centralDb: {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            get: vi.fn(async () => undefined),
          })),
        })),
      })),
    } as never,
    ...overrides,
  };
  // Tests don't exercise the lens; mirror effective role into actualRole.
  return { ...base, actualRole: base.role };
}

describe('person.fetchDetail', () => {
  beforeEach(() => vi.clearAllMocks());

  it('rejects no-session callers with UNAUTHORIZED', async () => {
    const caller = createCaller(makeCtx());
    await expect(caller.person.fetchDetail({ personId: 'p1' })).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  it('rejects no-membership callers with FORBIDDEN', async () => {
    const caller = createCaller(
      makeCtx({
        session: { user: { id: 'u1' } } as never,
        userId: 'u1',
      }),
    );
    await expect(caller.person.fetchDetail({ personId: 'p1' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('viewer can fetch detail (tree:view perm)', async () => {
    const caller = createCaller(
      makeCtx({
        session: { user: { id: 'u1' } } as never,
        userId: 'u1',
        familyId: 'f1',
        role: 'viewer',
        dbFilename: 'fake.db',
        familyDb: {} as never,
      }),
    );
    const result = await caller.person.fetchDetail({ personId: 'p1' });
    expect(result.detail).toBeDefined();
    expect(result.citationCount).toBe(3);
  });

  it('editor can fetch detail (tree:view perm)', async () => {
    const caller = createCaller(
      makeCtx({
        session: { user: { id: 'u1' } } as never,
        userId: 'u1',
        familyId: 'f1',
        role: 'editor',
        dbFilename: 'fake.db',
        familyDb: {} as never,
      }),
    );
    const result = await caller.person.fetchDetail({ personId: 'p1' });
    expect(result.detail).toBeDefined();
    expect(result.citationCount).toBe(3);
  });

  it('rejects empty personId with BAD_REQUEST', async () => {
    const caller = createCaller(
      makeCtx({
        session: { user: { id: 'u1' } } as never,
        userId: 'u1',
        familyId: 'f1',
        role: 'viewer',
        dbFilename: 'fake.db',
        familyDb: {} as never,
      }),
    );
    await expect(caller.person.fetchDetail({ personId: '' })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });
});

const minimalPersonInput = {
  givenName: 'Jane',
  surname: 'Doe',
  sex: 'F' as const,
  isLiving: true,
};

describe('person.createRelated', () => {
  beforeEach(() => vi.clearAllMocks());

  it('viewer cannot create related person → FORBIDDEN', async () => {
    const caller = createCaller(
      makeCtx({
        session: { user: { id: 'u1' } } as never,
        userId: 'u1',
        familyId: 'f1',
        role: 'viewer',
        dbFilename: 'fake.db',
        familyDb: {} as never,
      }),
    );
    await expect(caller.person.createRelated(minimalPersonInput)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('editor can create related person → returns { personId }', async () => {
    const caller = createCaller(
      makeCtx({
        session: { user: { id: 'u1' } } as never,
        userId: 'u1',
        familyId: 'f1',
        role: 'editor',
        dbFilename: 'fake.db',
        familyDb: {} as never,
      }),
    );
    const result = await caller.person.createRelated(minimalPersonInput);
    expect(result).toEqual({ personId: 'new-person-id' });
  });
});

describe('person.setUnconfirmed', () => {
  beforeEach(() => vi.clearAllMocks());
  const as = (role: 'viewer' | 'editor') =>
    createCaller(makeCtx({
      session: { user: { id: 'u1' } } as never, userId: 'u1', familyId: 'f1', role, dbFilename: 'fake.db', familyDb: {} as never,
    }));

  it('is for people who may edit', async () => {
    await expect(as('viewer').person.setUnconfirmed({ personIds: ['p1'], unconfirmed: true })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(setUnconfirmed).not.toHaveBeenCalled();
  });

  it('expires the tree and the quality score, but not when nothing changed', async () => {
    const { revalidateTag } = await import('next/cache');
    const expired = () => vi.mocked(revalidateTag).mock.calls.map(([tag]) => tag);
    setUnconfirmed.mockResolvedValueOnce([]);
    await as('editor').person.setUnconfirmed({ personIds: ['p1'], unconfirmed: true });
    expect(expired()).toEqual([]);
    expect(await as('editor').person.setUnconfirmed({ personIds: ['p1', 'p2'], unconfirmed: false })).toEqual({ changed: ['p1', 'p2'] });
    expect(expired()).toEqual(expect.arrayContaining(['tree-data', 'persons', 'quality']));
  });
});

describe('person.setRuledOut', () => {
  beforeEach(() => vi.clearAllMocks());
  const as = (role: 'viewer' | 'editor') =>
    createCaller(makeCtx({
      session: { user: { id: 'u1' } } as never, userId: 'u1', familyId: 'f1', role, dbFilename: 'fake.db', familyDb: {} as never,
    }));

  it('is for people who may edit', async () => {
    await expect(as('viewer').person.setRuledOut({ personIds: ['p1'], ruledOut: true })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(ruleOutPeople).not.toHaveBeenCalled();
  });

  it('passes the reason on, expires the tree, and answers with the links that were lost', async () => {
    const { revalidateTag } = await import('next/cache');
    expect(await as('editor').person.setRuledOut({ personIds: ['p1'], ruledOut: true, reason: ' Namesake ' })).toEqual({ changed: ['p1'], lost: 0 });
    expect(ruleOutPeople).toHaveBeenCalledWith(expect.anything(), { personIds: ['p1'], actorId: 'u1', reason: 'Namesake' });
    expect(vi.mocked(revalidateTag).mock.calls.map(([tag]) => tag)).toEqual(expect.arrayContaining(['tree-data', 'persons', 'quality']));
    expect(await as('editor').person.setRuledOut({ personIds: ['p1'], ruledOut: false })).toEqual({ changed: ['p1'], lost: 2 });
  });
});
