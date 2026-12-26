// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTableName, type Table } from 'drizzle-orm';
import { closeAllStreams, closeStreams, currentCursor, publish } from '@/lib/live/bus';

const withAuth = vi.fn();
vi.mock('@/lib/auth/api-guard', async () => {
  const { NextResponse } = await import('next/server');
  return {
    withAuth: (...args: unknown[]) => withAuth(...args),
    handleAuthError: (e: Error) => NextResponse.json({ error: e.message }, { status: 403 }),
  };
});

const { GET } = await import('@/app/api/live/route');

const first = async (res: Response) => {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let text = '';
  while (!text.includes('event: hello')) {
    const { done, value } = await reader.read();
    if (done) throw new Error(`No hello in: ${text}`);
    text += decoder.decode(value);
  }
  return text;
};

let on = 1;
const centralDb = {
  select: () => ({ from: (table: Table) => ({ where: () => ({
    get: async () => (getTableName(table) === 'family_registry' ? { on } : { id: 'u1', name: 'Anna', avatarUrl: null }),
  }) }) }),
};
beforeEach(() => {
  on = 1;
  withAuth.mockResolvedValue({ ctx: { familyId: 'fam-route', userId: 'u1', role: 'editor' }, centralDb });
});
afterEach(closeAllStreams);

describe('GET /api/live', () => {
  it('needs tree:view', async () => {
    const request = new Request('http://test/api/live');
    withAuth.mockRejectedValue(new Error('No access'));
    expect((await GET(request)).status).toBe(403);
    expect(withAuth).toHaveBeenCalledWith('tree:view', request);
  });

  it('refuses a family that has live editing off', async () => {
    on = 0;
    expect((await GET(new Request('http://test/api/live'))).status).toBe(403);
  });

  it('ends the streams of one family when it is turned off there', async () => {
    const running = await GET(new Request('http://test/api/live'));
    closeStreams('another-family');
    publish('fam-route', { kind: 'groups' });
    closeStreams('fam-route');
    expect(await running.text()).toContain('"kind":"groups"');
  });

  it('sends an event stream that nothing on the way may compress or buffer', async () => {
    const res = await GET(new Request('http://test/api/live'));
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(res.headers.get('cache-control')).toContain('no-transform');
    expect(res.headers.get('x-accel-buffering')).toBe('no');
    expect(res.headers.get('connection')).toBe('close');
  });

  it('prefers the cursor the browser sends when it reconnects', async () => {
    const start = currentCursor('fam-route');
    publish('fam-route', { kind: 'tree' });
    const url = `http://test/api/live?client=a&cursor=${start}`;
    expect(await first(await GET(new Request(url)))).toContain('"missed":true');
    const again = new Request(url, { headers: { 'Last-Event-ID': currentCursor('fam-route') } });
    expect(await first(await GET(again))).toContain('"missed":false');
  });

  // Last: there is no way back from shutting down.
  it('ends its streams on SIGTERM and sends browsers to the next server', async () => {
    const running = await GET(new Request('http://test/api/live'));
    process.emit('SIGTERM');
    expect(await running.text()).toContain('event: hello');
    const late = await GET(new Request('http://test/api/live'));
    expect(late.status).toBe(503);
    expect(late.headers.get('connection')).toBe('close');
  });
});
