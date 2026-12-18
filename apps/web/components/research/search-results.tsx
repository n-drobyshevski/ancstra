'use client';

import { useMemo, useState, useCallback } from 'react';

const COLLAPSED_STORAGE_KEY = 'ancstra:collapsed-providers';

function loadCollapsed(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(COLLAPSED_STORAGE_KEY);
    if (raw) return new Set(JSON.parse(raw));
  } catch { /* ignore */ }
  return new Set();
}
import { AlertTriangle, Check, ChevronDown, ChevronRight, Clock, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ProviderProgress } from '@/lib/research/search-client';
import { Skeleton } from '@/components/ui/skeleton';
import { SearchResultCard } from './search-result-card';
import { getProviderConfig } from './provider-badge';
import type { SearchResult } from '@ancstra/research';

interface SearchResultsProps {
  results: SearchResult[] | undefined;
  isLoading: boolean;
  error: Error | null;
  query: string;
  onBookmark?: () => void;
  onAskAi?: (prompt: string) => void;
  bookmarkedUrls?: Set<string>;
  /** Per-source progress from the streaming search. */
  providers?: ProviderProgress[];
  /** True once every source has answered (or timed out). */
  isComplete?: boolean;
  /** Results on screen are from the previous query; the new one is running. */
  isStale?: boolean;
}

interface ProviderGroup {
  providerId: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  results: SearchResult[];
}

export function SearchResults({
  results,
  isLoading,
  error,
  query,
  onBookmark,
  onAskAi,
  bookmarkedUrls,
  providers = [],
  isComplete = true,
  isStale = false,
}: SearchResultsProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(loadCollapsed);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const groups = useMemo(() => {
    if (!results || results.length === 0) return [];

    const map = new Map<string, SearchResult[]>();
    for (const r of results) {
      const list = map.get(r.providerId) ?? [];
      list.push(r);
      map.set(r.providerId, list);
    }

    // Arrival order (results are appended as each source answers), so groups
    // already on screen never jump when a slower source lands.
    const sorted: ProviderGroup[] = [...map.entries()].map(([providerId, providerResults]) => {
      const config = getProviderConfig(providerId);
      return {
        providerId,
        label: config.label,
        icon: config.icon,
        results: providerResults,
      };
    });

    return sorted;
  }, [results]);

  const toggleGroup = useCallback((providerId: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(providerId)) next.delete(providerId);
      else next.add(providerId);
      localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify([...next]));
      return next;
    });
  }, []);

  const nothingYet = !results || results.length === 0;
  if (!isStale && (isLoading || (nothingYet && !isComplete && !error))) {
    return (
      <div className="space-y-4 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-300" aria-busy="true" aria-label="Loading search results">
        {providers.length > 0 ? (
          <ProviderStatusStrip providers={providers} />
        ) : (
          <Skeleton className="h-4 w-28" />
        )}
        {[0, 1].map((g) => (
          <div key={g} className="space-y-2">
            {/* Group header skeleton */}
            <div className="flex items-center gap-2">
              <Skeleton className="size-3.5 rounded" />
              <Skeleton className="size-3.5 rounded" />
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-3 w-6" />
            </div>
            {/* Card skeletons */}
            <div className="space-y-3">
              {[0, 1].map((c) => (
                <div key={c} className="rounded-xl border border-l-3 border-l-muted p-4 space-y-3">
                  <div className="flex items-start justify-between">
                    <div className="space-y-2 flex-1">
                      <Skeleton className="h-4 w-20" />
                      <Skeleton className="h-5 w-3/4" />
                    </div>
                    <Skeleton className="h-5 w-14 rounded-md" />
                  </div>
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-2/3" />
                  <div className="flex gap-2 pt-1">
                    <Skeleton className="h-7 w-24 rounded-md" />
                    <Skeleton className="h-7 w-16 rounded-md" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
        Search failed: {error.message}
      </div>
    );
  }

  // Empty state now handled by ResearchHub, not here
  if (!query) {
    return null;
  }

  if (results && results.length === 0) {
    return (
      <div className="space-y-4 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200">
        <ProviderStatusStrip providers={providers} />
      <div className="py-12 text-center">
        <p className="text-sm text-muted-foreground mb-3">
          No results found for &ldquo;{query}&rdquo;.
        </p>
        <p className="text-xs text-muted-foreground">
          Try different search terms, broaden your source selection, or paste a direct URL.
        </p>
      </div>
      </div>
    );
  }

  if (!results) return null;

  const pendingCount = providers.filter((p) => p.status === 'pending').length;

  return (
    <div className="space-y-4 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200" aria-busy={isStale || undefined}>
      <div className="space-y-2">
        <p aria-live="polite" className="text-sm text-muted-foreground">
          {isStale ? (
            <span className="inline-flex items-center gap-1.5">
              <Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" />
              Searching for &ldquo;{query}&rdquo;…
            </span>
          ) : (
            <>
              {results.length} result{results.length !== 1 ? 's' : ''} found
              {!isComplete && pendingCount > 0 ? (
                <span> · still searching {pendingCount} source{pendingCount !== 1 ? 's' : ''}…</span>
              ) : null}
            </>
          )}
        </p>
        <ProviderStatusStrip providers={providers} />
      </div>
      {/* The previous query's results stay, dimmed, until the new search's
          first source answers: no blank-to-skeleton flash between searches. */}
      <div
        className={cn(
          'space-y-4 transition-opacity duration-200 motion-reduce:transition-none',
          isStale && 'pointer-events-none opacity-45',
        )}
      >
      {groups.map((group) => {
        const Icon = group.icon;
        const isCollapsed = collapsed.has(group.providerId);

        return (
          // A source that answers later fades in rather than popping in.
          <div key={group.providerId} className="space-y-2 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-300">
            <button
              type="button"
              onClick={() => toggleGroup(group.providerId)}
              className="flex w-full items-center gap-2 text-left text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
              aria-expanded={!isCollapsed}
            >
              {isCollapsed ? (
                <ChevronRight className="size-3.5" />
              ) : (
                <ChevronDown className="size-3.5" />
              )}
              <Icon className="size-3.5" />
              <span>{group.label}</span>
              <span className="text-xs font-normal">({group.results.length})</span>
            </button>
            {!isCollapsed && (() => {
              const INITIAL_SHOW = 5;
              const isExpanded = expanded.has(group.providerId);
              const visibleResults = isExpanded ? group.results : group.results.slice(0, INITIAL_SHOW);
              const hasMore = group.results.length > INITIAL_SHOW;
              const remaining = group.results.length - INITIAL_SHOW;

              return (
                <div className="space-y-3">
                  {visibleResults.map((result, i) => (
                    <div
                      key={`${result.providerId}-${result.externalId}`}
                      className="animate-fade-slide-in"
                      style={{ animationDelay: `${Math.min(i, 5) * 40}ms`, animationFillMode: 'backwards' }}
                    >
                      <SearchResultCard
                        result={result}
                        onBookmark={onBookmark}
                        onAskAi={onAskAi}
                        isBookmarked={!!result.url && !!bookmarkedUrls?.has(result.url)}
                      />
                    </div>
                  ))}
                  {hasMore && !isExpanded && (
                    <button
                      type="button"
                      onClick={() => setExpanded((prev) => new Set([...prev, group.providerId]))}
                      className="w-full rounded-lg border border-dashed border-border py-2 text-sm text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
                    >
                      Show {remaining} more from {group.label}
                    </button>
                  )}
                </div>
              );
            })()}
          </div>
        );
      })}
      </div>
    </div>
  );
}

/* ── Per-source progress ── */

function ProviderStatusStrip({ providers }: { providers: ProviderProgress[] }) {
  if (providers.length <= 1 && providers.every((p) => p.status === 'ok')) return null;
  return (
    <ul
      role="list"
      aria-label="Search sources"
      className="-mx-4 flex gap-1.5 overflow-x-auto scrollbar-none px-4 sm:mx-0 sm:flex-wrap sm:px-0"
    >
      {providers.map((p) => {
        const label = getProviderConfig(p.id).label || p.name;
        return (
          <li
            key={p.id}
            className={cn(
              'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs',
              p.status === 'pending' && 'text-muted-foreground',
              p.status === 'ok' && 'text-foreground/80',
              (p.status === 'error' || p.status === 'timeout') &&
                'border-status-warning-text/30 bg-status-warning-bg text-status-warning-text',
            )}
          >
            {p.status === 'pending' ? (
              <Loader2 aria-hidden className="size-3 motion-safe:animate-spin" />
            ) : p.status === 'ok' ? (
              <Check aria-hidden className="size-3 text-status-success-text" />
            ) : p.status === 'timeout' ? (
              <Clock aria-hidden className="size-3" />
            ) : (
              <AlertTriangle aria-hidden className="size-3" />
            )}
            <span>{label}</span>
            <span className="tabular-nums text-muted-foreground">
              {p.status === 'pending'
                ? 'searching'
                : p.status === 'ok'
                  ? p.count
                  : p.status === 'timeout'
                    ? 'too slow'
                    : 'unavailable'}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
