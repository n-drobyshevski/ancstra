// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act, waitFor, render } from '@testing-library/react';
import React from 'react';
import { useResearchSearch } from '@/lib/research/search-client';
import { ViewSwap } from '@/components/motion/view-swap';

/** A fetch whose NDJSON body the test writes line by line. */
function streamingFetch() {
  const streams: { push: (o: unknown) => void; close: () => void }[] = [];
  const fetchMock = vi.fn(async () => {
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (c) => { ctrl = c; } });
    const enc = new TextEncoder();
    streams.push({
      push: (o) => ctrl.enqueue(enc.encode(`${JSON.stringify(o)}\n`)),
      close: () => ctrl.close(),
    });
    return new Response(body, { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return streams;
}

const result = (id: string, providerId = 'a') =>
  ({ providerId, externalId: id, title: id, url: `https://x/${id}` }) as never;

afterEach(() => vi.unstubAllGlobals());

describe('useResearchSearch between queries', () => {
  it('keeps the previous results (stale) until the new search’s first source answers', async () => {
    const streams = streamingFetch();
    const { result: hook, rerender } = renderHook(({ q }) => useResearchSearch(q, true, 'stale-test'), {
      initialProps: { q: 'ivanov' },
    });

    await waitFor(() => expect(streams).toHaveLength(1));
    await act(async () => {
      streams[0].push({ type: 'start', providers: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] });
      streams[0].push({ type: 'provider', providerId: 'a', providerName: 'A', status: 'error', results: [result('old-1')], durationMs: 5 });
    });
    await waitFor(() => expect(hook.current.data?.results).toHaveLength(1));
    expect(hook.current.isStale).toBe(false);

    // New query: the old result stays up, marked stale, through the start line.
    rerender({ q: 'petrov' });
    await waitFor(() => expect(streams).toHaveLength(2));
    expect(hook.current.isStale).toBe(true);
    expect(hook.current.data?.results.map((r) => r.externalId)).toEqual(['old-1']);
    await act(async () => {
      streams[1].push({ type: 'start', providers: [{ id: 'a', name: 'A' }] });
    });
    expect(hook.current.isStale).toBe(true);
    expect(hook.current.providers.map((p) => p.status)).toEqual(['pending']);
    expect(hook.current.data?.results.map((r) => r.externalId)).toEqual(['old-1']);

    // First answer replaces it.
    await act(async () => {
      streams[1].push({ type: 'provider', providerId: 'a', providerName: 'A', status: 'ok', results: [result('new-1')], durationMs: 5 });
    });
    await waitFor(() => expect(hook.current.isStale).toBe(false));
    expect(hook.current.data?.results.map((r) => r.externalId)).toEqual(['new-1']);
  });

  it('starts from empty when nothing was on screen', async () => {
    const streams = streamingFetch();
    const { result: hook } = renderHook(() => useResearchSearch('sidorov', true, 'stale-test-2'));
    await waitFor(() => expect(streams).toHaveLength(1));
    expect(hook.current.isStale).toBe(false);
    expect(hook.current.isLoading).toBe(true);
  });
});

describe('ViewSwap', () => {
  it('renders its children (falls back to a keyed fragment without React ViewTransition)', () => {
    const { getByText, rerender } = render(<ViewSwap name="t" swapKey="tree"><p>tree</p></ViewSwap>);
    expect(getByText('tree')).toBeTruthy();
    rerender(<ViewSwap name="t" swapKey="fan"><p>fan</p></ViewSwap>);
    expect(getByText('fan')).toBeTruthy();
  });
});
