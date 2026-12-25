'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { Activity, AlertTriangle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ActivityEntry } from './activity-entry';
import { ActivityEntrySkeleton } from './activity-entry-skeleton';
import { Button } from '@/components/ui/button';
import {
  ActivityFilterBar,
  rangeForPreset,
  type ActivityDatePreset,
  type ActivityFilters,
  type ActivityFeedMember,
} from './activity-filter-bar';
import type { ActivityCategoryKey } from '@/lib/activity-config';
import {
  filterEntriesByVisibility,
  type ActivityVisibility,
} from '@/lib/activity-visibility';
import { useGroupItemsByRelativeBucket } from '@/lib/format-client';
import { cn } from '@/lib/utils';

interface ActivityItem {
  id: string;
  userId: string;
  userName: string;
  userAvatarUrl: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  summary: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

interface ActivityResponse {
  items: ActivityItem[];
  nextCursor: string | null;
}

export type { ActivityFeedMember };

interface ActivityFeedProps {
  familyId: string;
  visibility: ActivityVisibility;
  /** First page for the default (unfiltered) view, rendered on the server. */
  initialItems?: ActivityItem[];
  initialCursor?: string | null;
  /** Optional: family members for the actor filter dropdown. */
  members?: ActivityFeedMember[];
}

const PAGE_SIZE = 20;

const INITIAL_FILTERS: ActivityFilters = {
  category: 'all',
  userId: 'all',
  q: '',
  datePreset: 'all',
};

const DATE_PRESETS: readonly ActivityDatePreset[] = ['all', '24h', '7d', '30d'];

function isDefaultFilters(f: ActivityFilters): boolean {
  return (
    f.category === 'all' && f.userId === 'all' && !f.q.trim() && f.datePreset === 'all'
  );
}

/**
 * Filters live in the URL (`?tab=&by=&q=&range=`) so a filtered view survives
 * opening a person and coming back, and can be shared.
 */
function filtersFromSearchParams(
  sp: URLSearchParams,
  visibility: ActivityVisibility,
  members: ActivityFeedMember[] | undefined,
): ActivityFilters {
  const tab = sp.get('tab');
  const by = sp.get('by');
  const range = sp.get('range');
  return {
    category: visibility.categories.some((c) => c.key === tab)
      ? (tab as ActivityCategoryKey)
      : 'all',
    userId: by && members?.some((m) => m.userId === by) ? by : 'all',
    q: sp.get('q') ?? '',
    datePreset: DATE_PRESETS.includes(range as ActivityDatePreset)
      ? (range as ActivityDatePreset)
      : 'all',
  };
}

function writeFiltersToUrl(f: ActivityFilters) {
  const url = new URL(window.location.href);
  const set = (key: string, value: string | null) => {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  };
  set('tab', f.category === 'all' ? null : f.category);
  set('by', f.userId === 'all' ? null : f.userId);
  set('q', f.q.trim() || null);
  set('range', f.datePreset === 'all' ? null : f.datePreset);
  // Native history API: Next.js keeps useSearchParams in sync without a
  // server round-trip.
  window.history.replaceState(window.history.state, '', url);
}

function tabActions(
  visibility: ActivityVisibility,
  category: ActivityCategoryKey,
): string[] | null {
  if (category === 'all') return null;
  const cat = visibility.categories.find((c) => c.key === category);
  return cat?.actions ?? [];
}

export function ActivityFeed({
  familyId,
  visibility,
  initialItems,
  initialCursor,
  members,
}: ActivityFeedProps) {
  const tPage = useTranslations('activity.page');
  const tCommon = useTranslations('common');
  const searchParams = useSearchParams();

  const [filters, setFilters] = useState<ActivityFilters>(() =>
    filtersFromSearchParams(new URLSearchParams(searchParams.toString()), visibility, members),
  );
  // The server-rendered page is the unfiltered view: only use it when the URL
  // asks for that view.
  const canUseInitial = !!initialItems && isDefaultFilters(filters);

  const [items, setItems] = useState<ActivityItem[]>(() =>
    canUseInitial ? filterEntriesByVisibility(initialItems!, visibility) : [],
  );
  const [nextCursor, setNextCursor] = useState<string | null>(
    canUseInitial ? (initialCursor ?? null) : null,
  );
  const [loading, setLoading] = useState(!canUseInitial);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  // One controller for the current filter query. A newer query aborts the
  // older one (and its pagination), so a slow response can never overwrite
  // the results of a newer filter.
  const queryAbortRef = useRef<AbortController | null>(null);

  const buildParams = useCallback(
    (f: ActivityFilters, cursor?: string | null) => {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
      // The server intersects these with the role's allowlist; sending the
      // whole tab keeps pages full instead of narrowing client-side.
      const actions = tabActions(visibility, f.category);
      if (actions && actions.length > 0) params.set('actions', actions.join(','));
      if (f.userId !== 'all') params.set('userId', f.userId);
      if (f.q.trim()) params.set('q', f.q.trim());
      const range = rangeForPreset(f.datePreset);
      if (range.since) params.set('since', range.since);
      if (range.until) params.set('until', range.until);
      if (cursor) params.set('cursor', cursor);
      return params;
    },
    [visibility],
  );

  const narrowToTab = useCallback(
    (rows: ActivityItem[], category: ActivityCategoryKey) => {
      const visible = filterEntriesByVisibility(rows, visibility);
      const allowed = tabActions(visibility, category);
      if (!allowed) return visible;
      const allowedSet = new Set(allowed);
      return visible.filter((r) => allowedSet.has(r.action));
    },
    [visibility],
  );

  const fetchActivity = useCallback(
    async (params: URLSearchParams, signal: AbortSignal) => {
      const res = await fetch(`/api/families/${familyId}/activity?${params.toString()}`, {
        signal,
      });
      if (!res.ok) throw new Error(tPage('loadFailed'));
      return (await res.json()) as ActivityResponse;
    },
    [familyId, tPage],
  );

  const refetch = useCallback(
    (nextFilters: ActivityFilters) => {
      queryAbortRef.current?.abort();
      const controller = new AbortController();
      queryAbortRef.current = controller;

      // Keep the current rows on screen (dimmed) while the new query runs, so
      // switching tabs doesn't flash a skeleton.
      setLoading(true);
      setLoadingMore(false);
      setError(null);
      setLoadMoreError(null);

      fetchActivity(buildParams(nextFilters), controller.signal)
        .then((data) => {
          setItems(narrowToTab(data.items, nextFilters.category));
          setNextCursor(data.nextCursor);
          setLoading(false);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          setItems([]);
          setNextCursor(null);
          setError(err instanceof Error ? err.message : tPage('loadFailed'));
          setLoading(false);
        });
    },
    [buildParams, fetchActivity, narrowToTab, tPage],
  );

  // Initial client fetch when the server page can't be used (filtered URL, or
  // no SSR data).
  const didInitRef = useRef(false);
  useEffect(() => {
    if (didInitRef.current) return;
    didInitRef.current = true;
    if (!canUseInitial) refetch(filters);
    return undefined;
  }, [canUseInitial, filters, refetch]);

  useEffect(() => () => queryAbortRef.current?.abort(), []);

  const handleFiltersChange = useCallback(
    (next: ActivityFilters) => {
      setFilters(next);
      writeFiltersToUrl(next);
      refetch(next);
    },
    [refetch],
  );

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore || loading) return;
    const controller = queryAbortRef.current ?? new AbortController();
    queryAbortRef.current = controller;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const data = await fetchActivity(buildParams(filters, nextCursor), controller.signal);
      if (controller.signal.aborted) return;
      const fresh = narrowToTab(data.items, filters.category);
      setItems((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...fresh.filter((r) => !seen.has(r.id))];
      });
      setNextCursor(data.nextCursor);
    } catch (err) {
      if (controller.signal.aborted) return;
      setLoadMoreError(err instanceof Error ? err.message : tPage('loadMoreFailed'));
    } finally {
      if (!controller.signal.aborted) setLoadingMore(false);
    }
  }, [nextCursor, loadingMore, loading, fetchActivity, buildParams, filters, narrowToTab, tPage]);

  // Infinite scroll. Re-subscribing whenever the cursor changes means a page
  // that left the sentinel on screen immediately asks for the next one.
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || loadMoreError) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) void loadMore();
      },
      { rootMargin: '400px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [loadMore, loadMoreError]);

  const groupByBucket = useGroupItemsByRelativeBucket();
  const dateGroups = groupByBucket(items, (item) => item.createdAt);
  const hasActiveFilters = !isDefaultFilters(filters);
  const showSkeleton = loading && items.length === 0;

  return (
    <div className="space-y-4 pb-safe">
      <ActivityFilterBar
        visibility={visibility}
        members={members}
        filters={filters}
        onFiltersChange={handleFiltersChange}
      />

      {showSkeleton ? (
        <div className="divide-y" aria-busy="true">
          {Array.from({ length: 6 }).map((_, i) => (
            <ActivityEntrySkeleton key={i} />
          ))}
        </div>
      ) : error ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <AlertTriangle className="size-12 text-destructive/50" />
          <h2 className="mt-4 text-lg font-semibold">{tCommon('states.somethingWentWrong')}</h2>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">{error}</p>
          <Button variant="outline" className="mt-6" onClick={() => refetch(filters)}>
            {tCommon('buttons.tryAgain')}
          </Button>
        </div>
      ) : items.length === 0 && !nextCursor ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <Activity className="size-16 text-muted-foreground/30" />
          <h2 className="mt-4 text-lg font-semibold">{tPage('noActivityHere')}</h2>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            {tPage('tryClearingFilters')}
          </p>
          {hasActiveFilters ? (
            <Button
              variant="outline"
              className="mt-6"
              onClick={() => handleFiltersChange(INITIAL_FILTERS)}
            >
              {tPage('clearFilters')}
            </Button>
          ) : null}
        </div>
      ) : (
        <div
          aria-busy={loading}
          className={cn(
            'motion-safe:transition-opacity motion-safe:duration-150',
            loading && 'pointer-events-none opacity-50',
          )}
        >
          {loading ? <span className="sr-only">{tPage('updating')}</span> : null}
          {dateGroups.map((group) => (
            <section key={group.label} aria-label={group.label}>
              <h2 className="sticky top-(--app-chrome-h) z-10 -mx-3 bg-background/95 px-3 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground backdrop-blur-sm sm:mx-0 sm:px-2">
                {group.label}
              </h2>
              <ul role="list" className="divide-y">
                {group.items.map((item) => (
                  <li key={item.id}>
                    <ActivityEntry
                      userName={item.userName}
                      userAvatarUrl={item.userAvatarUrl}
                      action={item.action}
                      entityType={item.entityType}
                      entityId={item.entityId}
                      summary={item.summary}
                      createdAt={item.createdAt}
                      metadata={item.metadata}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ))}

          {loadingMore && (
            <div className="divide-y">
              {Array.from({ length: 3 }).map((_, i) => (
                <ActivityEntrySkeleton key={i} />
              ))}
            </div>
          )}
          {loadMoreError ? (
            <div className="flex flex-col items-center gap-2 py-6 text-center">
              <p className="text-sm text-muted-foreground">{loadMoreError}</p>
              <Button variant="outline" size="sm" onClick={() => {
                setLoadMoreError(null);
                void loadMore();
              }}>
                {tCommon('buttons.tryAgain')}
              </Button>
            </div>
          ) : nextCursor && !loadingMore ? (
            // The sentinel drives infinite scroll; the button is the fallback
            // for keyboard users and for when the observer can't fire.
            <div ref={sentinelRef} className="flex justify-center py-4">
              <Button variant="ghost" size="sm" onClick={() => void loadMore()}>
                {tPage('loadMore')}
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
