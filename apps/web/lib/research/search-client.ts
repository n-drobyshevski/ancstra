'use client';

import { useState, useEffect, useCallback } from 'react';
import type { SearchResult } from '@ancstra/research';

interface SearchResponse {
  results: SearchResult[];
  count: number;
}

interface ResearchItemsResponse {
  items: Array<{
    id: string;
    title: string;
    snippet: string | null;
    url: string | null;
    status: string;
    providerId: string | null;
    notes: string | null;
    createdAt: string;
    personIds: string[];
  }>;
}

// ── Module-level caches (survive component unmount/remount) ──

const searchCache = new Map<string, SearchState>();
const itemsCache = { data: null as ResearchItemsResponse | null };

function searchCacheKey(query: string, providers?: string) {
  return `${query}||${providers ?? ''}`;
}

export type ProviderSearchStatus = 'pending' | 'ok' | 'error' | 'timeout';

export interface ProviderProgress {
  id: string;
  name: string;
  status: ProviderSearchStatus;
  count: number;
  durationMs?: number;
}

interface SearchState {
  data: SearchResponse | null;
  providers: ProviderProgress[];
  isComplete: boolean;
  /** The previous query's results, still on screen while the new search
   *  waits for its first source (so the list doesn't blank to a skeleton). */
  stale?: boolean;
}

const EMPTY_STATE: SearchState = { data: null, providers: [], isComplete: false };

type StreamLine =
  | { type: 'start'; providers: { id: string; name: string }[] }
  | {
      type: 'provider';
      providerId: string;
      providerName: string;
      status: Exclude<ProviderSearchStatus, 'pending'>;
      results: SearchResult[];
      durationMs: number;
    }
  | { type: 'done' };

/**
 * Federated search that fills in as each source answers. The API streams one
 * NDJSON line per provider, so a fast archive shows up immediately instead of
 * waiting for the slowest source (the server times slow ones out).
 *
 * `isLoading` is true only until the first provider answers; `isComplete`
 * flips when every provider has settled. While a new search waits for its
 * first source, the previous results stay up with `isStale` set.
 */
export function useResearchSearch(query: string, enabled = true, providers?: string) {
  const key = searchCacheKey(query, providers);
  const cached = enabled && query ? searchCache.get(key) : undefined;

  const [state, setState] = useState<SearchState>(cached ?? EMPTY_STATE);
  const [error, setError] = useState<Error | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  // The setState branches here synchronize local query state with the
  // upstream query/enabled props (an external "store"). eslint-disabled per
  // the rule's documented "subscribe to external state" exception.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!enabled || !query) {
      setState(EMPTY_STATE);
      setError(null);
      setIsLoading(false);
      return;
    }

    const cachedResult = searchCache.get(key);
    if (cachedResult) {
      setState(cachedResult);
      setError(null);
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();
    // Keep what's on screen (dimmed by the caller) until the first source
    // answers; with nothing on screen, start from empty.
    setState((prev) => (prev.data?.results.length ? { ...prev, stale: true } : EMPTY_STATE));
    setIsLoading(true);
    setError(null);

    const params = new URLSearchParams({ q: query, stream: '1' });
    if (providers) params.set('providers', providers);

    let current: SearchState = { data: { results: [], count: 0 }, providers: [], isComplete: false };
    const apply = (line: StreamLine) => {
      if (line.type === 'start') {
        current = {
          ...current,
          providers: line.providers.map((p) => ({ id: p.id, name: p.name, status: 'pending', count: 0 })),
        };
        // Show the new sources as pending, but keep the old results until
        // one of them answers.
        setState((prev) => (prev.stale ? { ...prev, providers: current.providers } : current));
        return;
      } else if (line.type === 'provider') {
        const results = [...(current.data?.results ?? []), ...line.results];
        current = {
          data: { results, count: results.length },
          providers: current.providers.map((p) =>
            p.id === line.providerId
              ? { ...p, status: line.status, count: line.results.length, durationMs: line.durationMs }
              : p,
          ),
          isComplete: false,
        };
        setIsLoading(false);
      } else {
        current = { ...current, isComplete: true };
        setIsLoading(false);
      }
      setState(current);
    };

    (async () => {
      const res = await fetch(`/api/research/search?${params}`, { signal: controller.signal });
      if (!res.ok || !res.body) throw new Error(`Search failed (${res.status})`);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let nl: number;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const raw = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (raw) apply(JSON.parse(raw) as StreamLine);
        }
      }
      if (!current.isComplete) apply({ type: 'done' });
      // Don't pin a partial answer: a source that failed or timed out gets
      // another chance next time this query runs.
      if (current.providers.every((p) => p.status === 'ok')) searchCache.set(key, current);
    })().catch((err) => {
      if (controller.signal.aborted) return;
      // Keep whatever already arrived; only surface the error when nothing did.
      if ((current.data?.results.length ?? 0) > 0) {
        setState({ ...current, isComplete: true });
      } else {
        setState(EMPTY_STATE);
        setError(err instanceof Error ? err : new Error('Search failed'));
      }
      setIsLoading(false);
    });

    return () => controller.abort();
  }, [query, enabled, providers, key]);
  /* eslint-enable react-hooks/set-state-in-effect */

  return {
    data: state.data,
    providers: state.providers,
    isComplete: state.isComplete,
    isStale: !!state.stale,
    error,
    isLoading,
  };
}

export function useResearchItems(status?: string) {
  const [data, setData] = useState<ResearchItemsResponse | null>(itemsCache.data);
  const [error, setError] = useState<Error | null>(null);
  const [isLoading, setIsLoading] = useState(!itemsCache.data);

  const fetchItems = useCallback(async () => {
    setIsLoading(true);
    try {
      const params = status ? `?status=${status}` : '';
      const res = await fetch(`/api/research/items${params}`);
      if (!res.ok) throw new Error(`Failed to load items (${res.status})`);
      const json: ResearchItemsResponse = await res.json();
      itemsCache.data = json;
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Failed to load items'));
    } finally {
      setIsLoading(false);
    }
  }, [status]);

  useEffect(() => {
    // If we have cached items, show them immediately but still refresh in background
    if (itemsCache.data) {
      setData(itemsCache.data);
      setIsLoading(false);
    }
    fetchItems();
  }, [fetchItems]);

  return { data, error, isLoading, refetch: fetchItems };
}
