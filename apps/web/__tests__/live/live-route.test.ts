// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExperimentalFeatureDisabledError } from '@ancstra/auth';
import { closeAllStreams, currentCursor, publish } from '@/lib/live/bus';

const withAuthAndExperimental = vi.fn();
vi.mock('@/lib/auth/api-guard', async () => {
  const { NextResponse } = await import('next/server');
  return {
    withAuthAndExperimental: (...args: unknown[]) => withAuthAndExperimental(...args),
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

const centralDb = {
  select: () => ({ from: () => ({ where: () => ({ get: async () => ({ id: 'u1', name: 'Anna', avatarUrl: null }) }) }) }),
};
beforeEach(() => {
  withAuthAndExperimental.mockResolvedValue({ ctx: { familyId: 'fam-route', userId: 'u1', role: 'editor' }, centralDb });
});
afterEach(closeAllStreams);

describe('GET /api/live', () => {
  it('needs tree:view and the liveEditing feature', async () => {
    const request = new Request('http://test/api/live');
    withAuthAndExperimental.mockRejectedValue(new ExperimentalFeatureDisabledError('liveEditing'));
    expect((await GET(request)).status).toBe(403);
    expect(withAuthAndExperimental).toHaveBeenCalledWith('tree:view', 'liveEditing', request);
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
