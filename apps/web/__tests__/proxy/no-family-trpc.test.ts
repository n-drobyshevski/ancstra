import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

vi.mock('next-intl/middleware', () => ({ default: () => () => NextResponse.next() }));
vi.mock('@/lib/auth/last-seen-tracker', () => ({ bumpLastSeenAt: vi.fn(async () => true) }));
vi.mock('@/lib/db-singleton', () => ({
  getCentralDb: vi.fn(async () => ({
    select: () => ({ from: () => ({ where: () => ({ get: async () => ({ v: 0 }) }) }) }),
  })),
  getCentralDbSync: vi.fn(),
}));

let session: unknown = null;
vi.mock('@/auth', () => ({
  auth: vi.fn((handler: (req: unknown) => Promise<Response>) => (req: object) => handler(Object.assign(req, { auth: session }))),
}));

const { proxy } = await import('@/proxy');
const call = (path: string, headers: Record<string, string> = {}) =>
  proxy(new NextRequest(`http://localhost${path}`, { method: 'POST', headers }) as never, { params: Promise.resolve({}) } as never) as Promise<Response>;

describe('proxy: API calls from a user without a family', () => {
  beforeEach(() => {
    session = { user: { id: 'u-new', memberships: [], membershipsVersion: 0 } };
  });

  it('lets tRPC through, so the first family can be created', async () => {
    const res = await call('/api/trpc/family.create');
    expect(res.status).toBe(200);
    expect(res.headers.get('x-middleware-next')).toBe('1');
  });

  it('drops family headers sent by the client', async () => {
    const res = await call('/api/trpc/treeGroups.list', { 'x-family-id': 'someone-else' });
    expect(res.headers.get('x-middleware-request-x-family-id')).toBeNull();
    expect(res.headers.get('x-middleware-request-x-user-id')).toBe('u-new');
  });

  it('still refuses other API routes', async () => {
    expect((await call('/api/layouts')).status).toBe(403);
  });

  it('still refuses tRPC without a session', async () => {
    session = null;
    expect((await call('/api/trpc/treeGroups.list')).status).toBe(401);
  });
});
