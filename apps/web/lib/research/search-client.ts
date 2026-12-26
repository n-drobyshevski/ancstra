'use client';

import { useCallback, useEffect, useState } from 'react';
import type { SearchResult } from '@ancstra/research';

export interface SourceProgress {
  id: string;
  /** The words as sent, which can be fewer than the person typed. */
  query: string;
  status: 'pending' | 'ok' | 'error' | 'timeout';
}

export interface SearchState {
  results: SearchResult[];
  sources: SourceProgress[];
  /** Address of a result → the record it is saved as. */
  saved: Record<string, string>;
  /** Every source has answered or given up. */
  complete: boolean;
  /** The app itself did not answer. */
  failed: boolean;
}

const EMPTY: SearchState = { results: [], sources: [], saved: {}, complete: false, failed: false };

// Survives leaving the page, so "back" from a record shows the same list at once.
const finished = new Map<string, SearchState>();
const cacheKey = (query: string, sources: string) => `${sources}|${query}`;

type StreamLine =
  | { type: 'start'; providers: Array<{ id: string; query: string }> }
  | { type: 'provider'; providerId: string; status: 'ok' | 'error' | 'timeout'; results: SearchResult[]; saved: Record<string, string> }
  | { type: 'done' };

function next(state: SearchState, line: StreamLine): SearchState {
  if (line.type === 'start') return { ...state, sources: line.providers.map((p) => ({ ...p, status: 'pending' })) };
  if (line.type === 'done') return { ...state, complete: true };
  const seen = new Set(state.results.map((r) => r.url));
  return {
    ...state,
    results: [...state.results, ...line.results.filter((r) => !seen.has(r.url))],
    saved: { ...state.saved, ...line.saved },
    sources: state.sources.map((s) => (s.id === line.providerId ? { ...s, status: line.status } : s)),
  };
}

/**
 * Search the given sources ("web_search,nara"). Results fill in as each source
 * answers: the API sends one line of JSON per source. Remount (change `key`)
 * for another query.
 */
export function useRecordSearch(query: string, sources: string) {
  const key = cacheKey(query, sources);
  const [state, setState] = useState<SearchState>(() => finished.get(key) ?? EMPTY);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (finished.has(key)) return;
    const controller = new AbortController();
    let current = EMPTY;
    const show = (s: SearchState) => {
      if (controller.signal.aborted) return;
      current = s;
      setState(s);
    };

    (async () => {
      const res = await fetch(`/api/research/search?${new URLSearchParams({ q: query, providers: sources, stream: '1' })}`, { signal: controller.signal });
      if (!res.ok || !res.body) throw new Error(`Search failed: ${res.status}`);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const lines = (buffer + value).split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) if (line.trim()) show(next(current, JSON.parse(line) as StreamLine));
      }
      if (!current.complete) throw new Error('Search ended early');
      // A source that gave up gets another chance the next time.
      if (current.sources.every((s) => s.status === 'ok')) finished.set(key, current);
    })().catch(() => {
      show({ ...current, complete: true, failed: current.results.length === 0 });
    });
    return () => controller.abort();
  }, [key, query, sources, attempt]);

  const retry = useCallback(() => {
    setState(EMPTY);
    setAttempt((n) => n + 1);
  }, []);

  const markSaved = useCallback((url: string, id: string) => {
    setState((s) => {
      const after = { ...s, saved: { ...s.saved, [url]: id } };
      if (finished.has(key)) finished.set(key, after);
      return after;
    });
  }, [key]);

  return { ...state, retry, markSaved };
}
