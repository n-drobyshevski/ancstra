import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextResponse, type NextRequest } from 'next/server';

// Mock next-intl/middleware to a no-op passthrough.
vi.mock('next-intl/middleware', () => ({
  default: () => () => NextResponse.next(),
}));

// Spy on bumpLastSeenAt BEFORE importing proxy (hoisted by vi.mock)
const bumpLastSeenAtMock = vi.fn().mockResolvedValue(true);

vi.mock('@/lib/auth/last-seen-tracker', () => ({
  bumpLastSeenAt: bumpLastSeenAtMock,
}));

vi.mock('@/lib/db-singleton', () => ({
  getCentralDb: vi.fn(async () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          get: vi.fn(async () => ({ v: 1 })),
        }),
      }),
    }),
  })),
  getCentralDbSync: vi.fn(() => {
    const chain = {
      select: () => chain,
      from: () => chain,
      where: () => chain,
      orderBy: () => chain,
      limit: () => chain,
      all: vi.fn(() => []),
    };
    return chain;
  }),
}));

vi.mock('@ancstra/db', async (importOriginal) => {
  const original = await importOriginal<typeof import('@ancstra/db')>();
  return {
    ...original,
    ensureCentralSchema: vi.fn(async () => undefined),
  };
});

// Mock auth to be a transparent passthrough
let mockSession: { user: { id: string; memberships: { familyId: string; role: string; dbFilename: string }[]; membershipsVersion: number } } | null = null;

vi.mock('@/auth', () => ({
  auth: vi.fn(
    (handler: (req: NextRequest & { auth: typeof mockSession }) => Promise<Response>) =>
      (req: NextRequest) =>
        handler(Object.assign(req, { auth: mockSession })),
  ),
}));

// Import proxy AFTER mocks are hoisted
const { proxy } = await import('@/proxy');

const noopCtx = { params: Promise.resolve({}) };

function makeRequest(url: string, cookieHeader?: string): NextRequest {
  const headers = new Headers();
  if (cookieHeader) {
    headers.set('cookie', cookieHeader);
  }
  const req = new Request(url, { headers }) as unknown as NextRequest;

  const nextUrl = new URL(url);
  Object.defineProperty(req, 'nextUrl', { value: nextUrl, configurable: true });

  const cookieStore = new Map<string, string>();
  if (cookieHeader) {
    for (const part of cookieHeader.split(';')) {
      const [k, v] = part.trim().split('=');
      if (k && v !== undefined) cookieStore.set(k, v);
    }
  }
  Object.defineProperty(req, 'cookies', {
    value: {
      get: (name: string) => {
        const val = cookieStore.get(name);
        return val !== undefined ? { value: val } : undefined;
      },
    },
    configurable: true,
  });

  return req;
}

describe('proxy: landing page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lets signed-out visitors see the landing page at /', async () => {
    mockSession = null;
    const response = (await proxy(makeRequest('http://localhost/') as Parameters<typeof proxy>[0], noopCtx)) as Response;
    expect(response.headers.get('location')).toBeNull();
  });

  it('lets signed-out visitors see the localized landing page at /ru', async () => {
    mockSession = null;
    const response = (await proxy(makeRequest('http://localhost/ru') as Parameters<typeof proxy>[0], noopCtx)) as Response;
    expect(response.headers.get('location')).toBeNull();
  });

  it('sends signed-in users from / to the dashboard', async () => {
    mockSession = {
      user: {
        id: 'u1',
        memberships: [{ familyId: 'F1', role: 'owner', dbFilename: 'f1.db' }],
        membershipsVersion: 1,
      },
    };
    const response = (await proxy(makeRequest('http://localhost/') as Parameters<typeof proxy>[0], noopCtx)) as Response;
    expect([307, 302]).toContain(response.status);
    expect(new URL(response.headers.get('location')!).pathname).toBe('/dashboard');
  });

  it('still sends signed-out visitors on other pages to /login', async () => {
    mockSession = null;
    const response = (await proxy(makeRequest('http://localhost/tree') as Parameters<typeof proxy>[0], noopCtx)) as Response;
    expect(new URL(response.headers.get('location')!).pathname).toBe('/login');
  });
});
