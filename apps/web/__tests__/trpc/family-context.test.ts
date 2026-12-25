import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const authMock = vi.fn();
vi.mock('@/auth', () => ({ auth: () => authMock() }));
vi.mock('@/lib/db-singleton', () => ({ getCentralDb: vi.fn(async () => ({}) as never) }));
vi.mock('@ancstra/db', async () => ({
  ...(await vi.importActual<typeof import('@ancstra/db')>('@ancstra/db')),
  createFamilyDb: vi.fn(() => ({}) as never),
}));

import { createTRPCContext } from '@/server/api/init';

const one = { familyId: 'fam-1', role: 'owner', dbFilename: 'fam-1.db' };
const two = { familyId: 'fam-2', role: 'owner', dbFilename: 'fam-2.db' };
const signedInTo = (...memberships: unknown[]) =>
  authMock.mockResolvedValueOnce({ user: { id: 'u-1', memberships }, expires: '2099-01-01T00:00:00Z' });

describe('createTRPCContext family', () => {
  beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}));
  afterEach(() => void vi.restoreAllMocks());

  it('uses the family named in the header', async () => {
    signedInTo(one, two);
    const ctx = await createTRPCContext({ headers: new Headers({ 'x-family-id': 'fam-2' }) });
    expect(ctx.dbFilename).toBe('fam-2.db');
  });

  it('uses the only family when there is no header', async () => {
    signedInTo(one);
    expect((await createTRPCContext({ headers: new Headers() })).familyId).toBe('fam-1');
  });

  it('does not guess between several families', async () => {
    signedInTo(one, two);
    const ctx = await createTRPCContext({ headers: new Headers() });
    expect(ctx).toMatchObject({ userId: 'u-1', familyId: null, role: null, familyDb: null });
  });
});
