import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/auth/context', () => ({
  requireAuthContext: vi.fn(),
}));
vi.mock('@ancstra/db', async () => {
  const actual = await vi.importActual<typeof import('@ancstra/db')>('@ancstra/db');
  return { ...actual, createCentralDb: vi.fn() };
});
vi.mock('@ancstra/auth', async () => {
  const actual = await vi.importActual<typeof import('@ancstra/auth')>('@ancstra/auth');
  return {
    ...actual,
    createInvitation: vi.fn(),
    revokeInvite: vi.fn(),
    logActivity: vi.fn(),
    requirePermission: vi.fn(),
  };
});
vi.mock('next/cache', () => ({ revalidateTag: vi.fn() }));

import { GET, POST, DELETE } from '@/app/api/families/[id]/invitations/route';
import { requireAuthContext } from '@/lib/auth/context';
import { createCentralDb } from '@ancstra/db';
import { createInvitation, revokeInvite } from '@ancstra/auth';

// The caller is an admin of fam-A; every request below targets fam-B.
function adminOfA() {
  return {
    userId: 'u-admin',
    familyId: 'fam-A',
    role: 'admin' as const,
    actualRole: 'admin' as const,
    dbFilename: 'a.db',
  };
}

const paramsFor = (id: string) => ({ params: Promise.resolve({ id }) });
const url = (id: string, q = '') => `http://localhost:3000/api/families/${id}/invitations${q}`;

/** Minimal drizzle-ish chain whose terminal get()/all() returns `row`. */
function fakeDb(row: unknown) {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'from', 'where']) chain[m] = vi.fn(() => chain);
  chain.get = vi.fn(async () => row);
  chain.all = vi.fn(async () => (row ? [row] : []));
  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireAuthContext).mockResolvedValue(adminOfA());
});

describe('/api/families/[id]/invitations is scoped to the active family', () => {
  it('GET for another family is 403 and reads nothing', async () => {
    const res = await GET(new Request(url('fam-B')), paramsFor('fam-B'));
    expect(res.status).toBe(403);
    expect(createCentralDb).not.toHaveBeenCalled();
  });

  it('POST for another family is 403 and creates nothing', async () => {
    const req = new Request(url('fam-B'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'editor' }),
    });
    const res = await POST(req, paramsFor('fam-B'));
    expect(res.status).toBe(403);
    expect(createInvitation).not.toHaveBeenCalled();
  });

  it('DELETE for another family is 403', async () => {
    const res = await DELETE(new Request(url('fam-B', '?id=inv-B'), { method: 'DELETE' }), paramsFor('fam-B'));
    expect(res.status).toBe(403);
    expect(revokeInvite).not.toHaveBeenCalled();
  });

  it("DELETE of another family's invitation id through your own family is 404", async () => {
    vi.mocked(createCentralDb).mockReturnValue(fakeDb(undefined) as never);
    const res = await DELETE(new Request(url('fam-A', '?id=inv-B'), { method: 'DELETE' }), paramsFor('fam-A'));
    expect(res.status).toBe(404);
    expect(revokeInvite).not.toHaveBeenCalled();
  });

  it('DELETE of your own family invitation revokes it', async () => {
    vi.mocked(createCentralDb).mockReturnValue(fakeDb({ id: 'inv-A' }) as never);
    const res = await DELETE(new Request(url('fam-A', '?id=inv-A'), { method: 'DELETE' }), paramsFor('fam-A'));
    expect(res.status).toBe(204);
    expect(revokeInvite).toHaveBeenCalledWith(expect.anything(), 'inv-A', 'u-admin');
  });
});
