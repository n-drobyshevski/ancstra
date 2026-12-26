// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';

vi.mock('next-intl/middleware', () => ({ default: () => () => NextResponse.next() }));
vi.mock('@/auth', () => ({ auth: vi.fn((handler: unknown) => handler) }));

const { config } = await import('@/proxy');
const matches = (url: string) => unstable_doesMiddlewareMatch({ config, nextConfig: {}, url });

describe('proxy matcher', () => {
  // The proxy resolves the open family. A tRPC path ends in a procedure name,
  // and an all-lowercase one (`.list`, `.delete`) looks like a file extension.
  it.each([
    '/api/trpc/treeGroups.list',
    '/api/trpc/treeGroups.create',
    '/api/trpc/family.delete',
    '/api/trpc/gedcom.export',
    '/api/trpc/experimental.getMyState,userPreferences.get,treeGroups.list?batch=1',
    '/api/trpc/family.listMine',
    '/ru/tree',
    '/api/layouts',
    '/api/live',
    '/api/live/presence',
    '/api/health/anything-else',
    '/api/healthcheck',
  ])('runs for %s', (url) => {
    expect(matches(url)).toBe(true);
  });

  it.each(['/logo.png', '/favicon.ico', '/_next/static/chunks/a.js', '/api/mcp', '/api/auth/session', '/api/oauth/token', '/api/live/motion', '/api/health'])(
    'skips %s',
    (url) => {
      expect(matches(url)).toBe(false);
    },
  );
});
