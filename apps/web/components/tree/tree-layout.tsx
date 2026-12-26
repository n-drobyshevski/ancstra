'use client';

import { TreeListSearch } from './tree-list-search';
import { TreeFanChart } from './tree-fan-chart';
import { TreeUnconfirmed, UnconfirmedGraphEmpty } from './tree-unconfirmed';
import { UnconfirmedViewSwitch } from './unconfirmed-view-switch';
import { TreeJumpSearch } from './tree-jump-search';
import { TreeViewToggle } from './tree-view-toggle';
import { defaultFanRoot } from '@/lib/tree/fan';
import { readHomePerson } from '@/lib/tree/view-prefs-storage';
import { useHasPermission } from '@/lib/auth/use-has-permission';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { TreeCanvasSkeleton } from '@/components/skeletons/tree-canvas-skeleton';
import { TreeFanSkeleton } from '@/components/skeletons/tree-fan-skeleton';
import { TreeTableBodySkeleton } from '@/components/skeletons/tree-table-skeleton';
import type { PhoneTreeLayout } from '@/lib/tree/phone-layout';
import {
  Suspense,
  ViewTransition,
  addTransitionType,
  use,
  useState,
  useCallback,
  useEffect,
  useMemo,
  useOptimistic,
  useRef,
  useTransition,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from 'react';
import {
  LazyTreeCanvas,
  LazyTreeTable,
  TREE_VIEW_TRANSITION,
  TREE_CHARTS,
  TreePendingTabContext,
  isUnconfirmedChart,
  preloadTreeView,
  type TreeChart,
  type TreeTab,
} from './tree-view-switch';
import { useSearchParams, useRouter, usePathname } from 'next/navigation';
import { useQueryStates } from 'nuqs';
import type { PersonListItem, RuledOutPerson, TreeData } from '@ancstra/shared';
// Note: buildRelationships is no longer needed — table view receives
// server-precomputed relationships, and the canvas does not consume them.
import { PersonPalette } from './person-palette';
import { TreeDetailPanel } from './tree-detail-panel';
import { MobileDetailSheet } from './mobile-detail-sheet';
import { MobileViewBar } from './mobile-view-bar';
import { TreeTableToolbar } from './tree-table-toolbar';
import { TreeActiveFilters } from './tree-active-filters';
import { TreeSidebarClient } from './tree-sidebar-client';
import { useSeeOnTree } from './use-see-on-tree';
import { useLiveTree } from './use-live-tree';
import { useAnnounce } from './live-updates';
import { PeopleOnline } from './people-online';
import { Separator } from '@/components/ui/separator';
import { useSidebar } from '@/components/ui/sidebar';
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { LayoutGrid, Download, Layers } from 'lucide-react';
import { deriveLegacyFilterState } from './tree-utils';
import { computeAncestors, computeDescendants } from '@/lib/tree/topology';
import { unlinkedUnconfirmed } from '@ancstra/shared/unconfirmed';
import {
  treeTableParsers,
  type TreeDensity,
  type TreeSexValue,
  TREE_LIVING_VALUES,
  type TreeLivingValue,
  type TreeSortKey,
  type TreeSortDir,
  type TreeHidableColumn,
} from '@/lib/tree/search-params';
import {
  readSurnameHighlightStyle,
  writeSurnameHighlightStyle,
  type SurnameHighlightStyle,
} from '@/lib/tree/view-prefs-storage';
import { normalizeSurname } from '@/lib/tree/surname-highlight';
import type { TreePersonRow } from './tree-table-columns';
import type { TreeTableRelationships } from '@/lib/persons/query-tree-table-rows';
import type { TreeYearBounds } from '@/lib/persons/year-bounds';
import type { DefaultTreeLayout } from '@/lib/cache/tree';
import { LayoutMemory } from '@/lib/tree/layout-memory';
import type { ProposedRelationshipForCanvas } from '@/lib/queries';
import { personDetailCache } from '@/lib/tree/person-detail-cache';
import { useClientHydratedState } from '@/hooks/use-client-hydrated-state';

const NOBODY: ReadonlySet<string> = new Set();

const DENSITY_STORAGE_KEY = 'tree-table-density';

function readStoredDensity(): TreeDensity | null {
  if (typeof window === 'undefined') return null;
  const v = window.localStorage.getItem(DENSITY_STORAGE_KEY);
  return v === 'compact' || v === 'comfortable' || v === 'spacious' ? v : null;
}

// Both carry their own skeleton while the chunk loads; without one the page
// went blank between the server skeleton and the first canvas paint. The
// canvas renders its toolbar itself, so its skeleton includes the toolbar;
// the table's toolbar is already on screen, so only the body is drawn.
// Once a chunk is loaded neither suspends (see tree-view-switch.tsx).
function TreeCanvas(props: ComponentProps<typeof LazyTreeCanvas>) {
  return (
    <Suspense fallback={<TreeCanvasSkeleton />}>
      <LazyTreeCanvas {...props} />
    </Suspense>
  );
}

function TreeTable(props: ComponentProps<typeof LazyTreeTable>) {
  return (
    <Suspense fallback={<TreeTableBodySkeleton inset={false} />}>
      <LazyTreeTable {...props} />
    </Suspense>
  );
}

// The pane crossfades only on view switches (transitions tagged
// TREE_VIEW_TRANSITION). Classes are styled in globals.css.
const PANE_ENTER = { [TREE_VIEW_TRANSITION]: 'tree-pane-in', default: 'none' };
const PANE_EXIT = { [TREE_VIEW_TRANSITION]: 'tree-pane-out', default: 'none' };

type PhoneLayoutSource = {
  treeData: TreeData;
  promise: Promise<PhoneTreeLayout | null>;
};

/**
 * Waits for the server-computed phone layout, then hands it to the canvas.
 * Only the layout made for this exact `treeData` object is used: after a
 * refresh brings new tree data, the canvas lays the new tree out itself
 * instead of suspending again.
 */
function PhoneLayoutGate({
  source,
  treeData,
  children,
}: {
  source: PhoneLayoutSource | null;
  treeData: TreeData;
  children: (layout: PhoneTreeLayout | null) => ReactNode;
}) {
  const layout = source && source.treeData === treeData ? use(source.promise) : null;
  return children(layout);
}

export type TreeViewData =
  | {
      kind: 'canvas';
      treeData: TreeData;
      /** Server-preloaded default layout — eliminates the post-mount position
       *  flash. May be null if the user has no saved layouts yet. */
      defaultLayout: DefaultTreeLayout | null;
      /** Pending proposed relationships rendered as a toggleable overlay
       *  when `prefs.showProposals` is true. */
      proposedRelationships: ProposedRelationshipForCanvas[];
      /** People marked as not ours. They are left out of `treeData`. */
      ruledOut: RuledOutPerson[];
      /** Phones only: canvas positions computed on the server, streamed
       *  after the tree data. null when the server didn't compute one. */
      phoneLayout?: Promise<PhoneTreeLayout | null> | null;
    }
  | {
      kind: 'table';
      rows: TreePersonRow[];
      total: number;
      relationships: TreeTableRelationships;
      hasMore: boolean;
      yearBounds: TreeYearBounds;
      /** Unconfirmed people without a link to the family, shown or not. */
      unlinkedCount: number;
    };

interface TreeLayoutProps {
  viewData: TreeViewData;
  focusPersonId?: string;
}

const DESKTOP_QUERY = '(min-width: 768px)';
function subscribeDesktop(onChange: () => void) {
  const mql = window.matchMedia(DESKTOP_QUERY);
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}
const getDesktop = () => window.matchMedia(DESKTOP_QUERY).matches;
const getDesktopServer = (): boolean | null => null;

export function TreeLayout({ viewData, focusPersonId }: TreeLayoutProps) {
  const tMobileMenu = useTranslations('tree.mobile.toolbarMenu');
  const tGroups = useTranslations('tree.groups');
  // Desktop and phone layouts both live in the markup (CSS picks one), but
  // only the visible one mounts a canvas: each instance runs its own layout
  // and React Flow store. null until the viewport is known (server render,
  // hydration) — a skeleton stands in until then.
  // The table follows the same rule: a hidden instance measures as fully
  // visible, so its infinite scroll kept asking for the next page.
  const isDesktop = useSyncExternalStore(subscribeDesktop, getDesktop, getDesktopServer);
  // The first page load's phone layout, pinned to the tree it was made for.
  // Later refreshes send a new promise; the mounted canvas doesn't need it.
  const [phoneLayoutSource] = useState<PhoneLayoutSource | null>(() =>
    viewData.kind === 'canvas' && viewData.phoneLayout
      ? { treeData: viewData.treeData, promise: viewData.phoneLayout }
      : null,
  );
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const { open: sidebarOpen, setOpen: setSidebarOpen, isMobile: sidebarMobile } = useSidebar();

  const view = (searchParams.get('view') ?? 'canvas') as 'canvas' | 'table';
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [selectedPerson, setSelectedPerson] = useState<PersonListItem | null>(null);
  useAnnounce('personId', selectedPerson?.id ?? null);
  // The selection holds a copy of the person from the tree as it was then.
  // Take the new one with every load, and close the panel when they are gone.
  const loadedByOthers = useLiveTree();
  const tLive = useTranslations('tree.live');
  const tUnconfirmed = useTranslations('tree.unconfirmed');
  const shownTree = useRef(viewData);
  useEffect(() => {
    const previous = shownTree.current;
    shownTree.current = viewData;
    if (previous === viewData) return;
    const others = loadedByOthers();
    if (!selectedPerson || viewData.kind !== 'canvas' || previous.kind !== 'canvas') return;
    const has = (p: PersonListItem) => p.id === selectedPerson.id;
    const now = viewData.treeData.persons.find(has);
    if (now) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- follows the server's data
      setSelectedPerson(now);
    } else if (previous.treeData.persons.some(has)) {
      setSelectedPerson(null);
      if (others) toast.info(tLive('personGone', { name: `${selectedPerson.givenName} ${selectedPerson.surname}`.trim() }));
    }
  }, [viewData, selectedPerson, loadedByOthers, tLive]);
  // Vaul snap of the mobile detail sheet — lifted up from MobileDetailSheet
  // so TreeCanvas can key its Controls offset (zoom + fit-view) on the
  // current depth. Reset to peek (0.35) whenever the selection changes so
  // each new person opens at the same minimal depth.
  const [detailSnap, setDetailSnap] = useState<number | string | null>(0.35);
  // Reset to peek depth whenever the selected person changes — done in
  // render via prev-compare instead of useEffect to avoid the cascading
  // render the effect would cause.
  const [prevSelectedId, setPrevSelectedId] = useState<string | undefined>(
    selectedPerson?.id,
  );
  if (selectedPerson?.id !== prevSelectedId) {
    setPrevSelectedId(selectedPerson?.id);
    if (selectedPerson) setDetailSnap(0.35);
  }
  const [focusKey, setFocusKey] = useState(0);
  // Every switch of view opens a new canvas; the cards should stand as they were left.
  const [layoutMemory] = useState(() => new LayoutMemory());
  const [runtimeFocusId, setRuntimeFocusId] = useState<string | undefined>(undefined);

  // Preload the URL-focused person so the panel opens instantly when the tree settles.
  useEffect(() => {
    if (focusPersonId) void personDetailCache.prefetch(focusPersonId);
  }, [focusPersonId]);

  // Revalidate cached entries when the tab regains focus — covers cross-tab edits.
  useEffect(() => {
    const onFocus = () => personDetailCache.invalidateAll();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  // URL-driven shared filter state (sex, living, search, sort, dir, hide).
  const [isFilterPending, startFiltersTransition] = useTransition();
  const [filters, setFilters] = useQueryStates(treeTableParsers, {
    shallow: false, // server reads these to refetch the table page
    history: 'replace',
    startTransition: startFiltersTransition,
  });

  // Legacy FilterState shape (nested booleans) needed by MobileViewBar's
  // inline sex/living toggles. The canvas reads URL filter state directly via
  // useTreeTableFilters() and computes its own derivation; this one is for
  // the parent-level mobile view bar only.
  const filterState = useMemo(
    () => deriveLegacyFilterState({ sex: filters.sex, living: filters.living }),
    [filters.sex, filters.living],
  );

  // Density (localStorage; mobile defaults to compact post-mount).
  const [density, setDensity] = useClientHydratedState<TreeDensity>(
    'comfortable',
    () => {
      const stored = readStoredDensity();
      if (stored) return stored;
      if (window.matchMedia('(max-width: 767px)').matches) return 'compact';
      return 'comfortable';
    },
  );

  const handleDensityChange = useCallback((next: TreeDensity) => {
    setDensity(next);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(DENSITY_STORAGE_KEY, next);
    }
  }, [setDensity]);

  const [showGaps, setShowGaps] = useState(false);

  // Surname-branch highlight state.
  // - Active surname lives in the URL (shareable, history-friendly) — empty
  //   string means "no highlight".
  // - Apply-as preference (overlay vs replace) is a long-lived UI choice and
  //   lives in localStorage. Hydration-safe pattern: start with `'overlay'`
  //   on the server render, then sync from storage post-mount.
  // `highlightSurname` parser has `withDefault('')`, but the actual nuqs
  // runtime briefly returns undefined under Turbopack HMR after sibling
  // hooks re-bind to the same parsers. Guarding here keeps the page from
  // crashing while keeping the typed contract elsewhere.
  const rawHighlightSurname = filters.highlightSurname ?? '';
  const activeHighlightSurname = rawHighlightSurname.trim()
    ? normalizeSurname(rawHighlightSurname)
    : null;
  const [surnameHighlightStyle, setSurnameHighlightStyleState] =
    useClientHydratedState<SurnameHighlightStyle>(
      'overlay',
      () => readSurnameHighlightStyle() ?? 'overlay',
    );
  const handleSurnameHighlightStyleChange = useCallback(
    (next: SurnameHighlightStyle) => {
      setSurnameHighlightStyleState(next);
      writeSurnameHighlightStyle(next);
    },
    [setSurnameHighlightStyleState],
  );
  const handleHighlightSurnameChange = useCallback(
    (next: string | null) => {
      const normalized = next ? normalizeSurname(next) : '';
      void setFilters({ highlightSurname: normalized, page: 1 });
    },
    [setFilters],
  );

  // Topology lifted to URL (phase 2): the server uses the anchor + mode to
  // restrict the table page via the closure table; the canvas reads the same
  // params and computes locally for snappiness.
  const topologyMode = filters.topologyMode;
  const setTopologyMode = useCallback(
    (mode: 'all' | 'ancestors' | 'descendants') => {
      void setFilters({
        topologyMode: mode,
        topologyAnchor:
          mode === 'all' ? '' : (filters.topologyAnchor || selectedPerson?.id || ''),
        page: 1,
      });
    },
    [setFilters, filters.topologyAnchor, selectedPerson],
  );
  const topologyReferenceId = filters.topologyAnchor || null;

  // Topology only applies to canvas in phase 1 (table view is server-paginated
  // and topology pushdown is phase 2). In table mode topologyVisibleIds is
  // always null.
  const topologyVisibleIds = useMemo<Set<string> | null>(() => {
    if (viewData.kind !== 'canvas') return null;
    if (topologyMode === 'all' || !topologyReferenceId) return null;
    const result =
      topologyMode === 'ancestors'
        ? computeAncestors(topologyReferenceId, viewData.treeData)
        : computeDescendants(topologyReferenceId, viewData.treeData, {
            includeCoParents: true,
          });
    result.add(topologyReferenceId);
    return result;
  }, [topologyMode, topologyReferenceId, viewData]);

  // The canvas view can draw the tree, a circular ancestor fan, or the
  // unconfirmed people as a list or a graph. The server sends the same data
  // for all, so the chart is client state mirrored into the URL; it follows
  // the URL again on back/forward.
  const chartParam = searchParams.get('chart');
  const urlChart: TreeChart = TREE_CHARTS.find((c) => c === chartParam) ?? 'tree';
  const [chart, setChartState] = useState<TreeChart>(urlChart);
  const [prevUrlChart, setPrevUrlChart] = useState(urlChart);
  if (urlChart !== prevUrlChart) {
    setPrevUrlChart(urlChart);
    setChartState(urlChart);
  }

  // Unconfirmed people without a link to the family stay off the tree until
  // asked for. A lineage filter shows whoever it finds: its anchor may be one
  // of them.
  const unlinked = useMemo(
    () => (viewData.kind === 'canvas' ? unlinkedUnconfirmed(viewData.treeData) : NOBODY),
    [viewData],
  );
  const showUnlinked = filters.unconfirmed;
  const setShowUnlinked = useCallback(
    (shown: boolean) => {
      // The canvas already has everyone; only the list asks the server again.
      void setFilters({ unconfirmed: shown, page: 1 }, { shallow: viewData.kind === 'canvas' });
    },
    [setFilters, viewData.kind],
  );
  // Drawn on their own as a graph. A lineage filter set on the tree finds
  // none of them, so there only one that starts from them counts.
  const onlyUnlinked = chart === 'unconfirmed-graph';
  const lineageApplies = !onlyUnlinked || !topologyReferenceId || unlinked.has(topologyReferenceId);
  const shownIds = useMemo<ReadonlySet<string> | null>(() => {
    if (onlyUnlinked && !(topologyVisibleIds && lineageApplies)) return unlinked;
    if (topologyVisibleIds || viewData.kind !== 'canvas') return topologyVisibleIds;
    if (showUnlinked || unlinked.size === 0) return null;
    return new Set(viewData.treeData.persons.filter((p) => !unlinked.has(p.id)).map((p) => p.id));
  }, [topologyVisibleIds, viewData, showUnlinked, unlinked, onlyUnlinked, lineageApplies]);
  const unconfirmedToggle = {
    count: viewData.kind === 'canvas' ? unlinked.size : viewData.unlinkedCount,
    shown: showUnlinked,
    onChange: setShowUnlinked,
  };
  // A link to someone hidden (/tree?focus=...) brings them back. Once per
  // link, so that they can be hidden again.
  const revealedFocus = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (viewData.kind !== 'canvas') {
      revealedFocus.current = undefined;
      return;
    }
    if (!focusPersonId || revealedFocus.current === focusPersonId) return;
    revealedFocus.current = focusPersonId;
    if (unlinked.has(focusPersonId)) setShowUnlinked(true);
  }, [viewData.kind, focusPersonId, unlinked, setShowUnlinked]);

  const topologyReferenceName = useMemo(() => {
    if (!topologyReferenceId) return null;
    if (viewData.kind === 'canvas') {
      const person = viewData.treeData.persons.find((p) => p.id === topologyReferenceId);
      return person ? `${person.givenName} ${person.surname}` : null;
    }
    const person = viewData.rows.find((p) => p.id === topologyReferenceId);
    return person ? `${person.givenName} ${person.surname}` : null;
  }, [topologyReferenceId, viewData]);

  // Auto-clear topology when the anchor person no longer exists in the
  // canvas data — covers two cases: user deleted the anchor, or arrived
  // with a stale URL (e.g., bookmark to /tree?topologyAnchor=<deleted-id>).
  // Without this, computeAncestors/computeDescendants on a missing id
  // returns an empty set and the canvas hides every person — blank
  // tree with no recovery path except manually clearing via the toolbar.
  // Silent reset (no toast) — if the user just deleted the anchor, the
  // existing "Person deleted" toast covers communication. Only canvas
  // mode is authoritative for absence (table mode is server-paginated
  // and the row may simply be off the current page).
  useEffect(() => {
    if (viewData.kind !== 'canvas') return;
    if (topologyMode === 'all' || !topologyReferenceId) return;
    const exists = viewData.treeData.persons.some(
      (p) => p.id === topologyReferenceId,
    );
    if (!exists) {
      void setFilters({ topologyMode: 'all', topologyAnchor: '', page: 1 });
    }
  }, [viewData, topologyMode, topologyReferenceId, setFilters]);

  // Switching views. The charts swap on the client; List ↔ any chart
  // needs the other view's data, so it navigates. Both run as one transition
  // tagged TREE_VIEW_TRANSITION, which the panes below crossfade on.
  // `shownTab` moves to the picked tab at once and falls back to the real
  // one when the transition ends, so the toggles never lag the click.
  const currentTab: TreeTab = viewData.kind === 'table' ? 'list' : chart;
  const [shownTab, setShownTab] = useOptimistic(currentTab);
  const [isViewPending, startViewSwitch] = useTransition();
  // Radix tabs report one click twice (mousedown, then focus) before the
  // first switch re-renders; without this guard each click added two
  // history entries and Back seemed to do nothing.
  const requestedTab = useRef<TreeTab | null>(null);
  useEffect(() => {
    if (!isViewPending) requestedTab.current = null;
  }, [isViewPending, currentTab]);
  const switchTab = useCallback(
    (tab: TreeTab, opts?: { showUnlinked?: boolean }) => {
      if (tab === (requestedTab.current ?? shownTab)) return;
      requestedTab.current = tab;
      const params = new URLSearchParams(searchParams.toString());
      if (tab === 'list') {
        params.set('view', 'table');
        // The fan is a way to look at the tree, to come back to. This isn't.
        if (isUnconfirmedChart(params.get('chart'))) params.delete('chart');
      } else {
        params.set('view', 'canvas');
        if (tab === 'tree') params.delete('chart');
        else params.set('chart', tab);
      }
      if (opts?.showUnlinked) params.set('unconfirmed', 'true');
      const url = `${pathname}?${params.toString()}`;
      startViewSwitch(() => {
        setShownTab(tab);
        if (tab !== 'list') setChartState(tab);
        if (tab !== 'list' && viewData.kind === 'canvas') {
          addTransitionType(TREE_VIEW_TRANSITION);
          // Next keeps useSearchParams in step with pushState, without a
          // server request.
          window.history.pushState(null, '', url);
        } else {
          router.push(url, { scroll: false, transitionTypes: [TREE_VIEW_TRANSITION] });
        }
      });
    },
    [shownTab, setShownTab, searchParams, pathname, viewData.kind, router],
  );
  const setView = useCallback(
    (v: 'canvas' | 'table') => switchTab(v === 'table' ? 'list' : chart),
    [switchTab, chart],
  );
  // The Unconfirmed tab opens as it was last seen, as a list at first.
  const unconfirmedChart = useRef<TreeChart>('unconfirmed');
  useEffect(() => {
    if (isUnconfirmedChart(currentTab)) unconfirmedChart.current = chart;
  }, [currentTab, chart]);
  const setChart = useCallback(
    (c: TreeChart) => switchTab(c === 'unconfirmed' && !isUnconfirmedChart(currentTab) ? unconfirmedChart.current : c),
    [switchTab, currentTab],
  );
  const pendingTab = shownTab !== currentTab ? shownTab : null;
  const focusId = runtimeFocusId ?? focusPersonId;
  const linkedCount = onlyUnlinked && viewData.kind === 'canvas'
    ? viewData.treeData.persons.filter((p) => p.unconfirmed && !unlinked.has(p.id)).length
    : 0;
  const canvasNote = linkedCount > 0 ? tUnconfirmed('view.onTree', { count: linkedCount }) : null;
  const canvasFocusId = onlyUnlinked && focusId && !unlinked.has(focusId) ? undefined : focusId;

  // Fetch the other view's code while the browser is idle, so the first
  // switch to it doesn't wait on a chunk and flash its skeleton.
  useEffect(() => {
    const other: TreeTab = viewData.kind === 'table' ? 'tree' : 'list';
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(() => preloadTreeView(other), { timeout: 4000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(() => preloadTreeView(other), 1500);
    return () => window.clearTimeout(id);
  }, [viewData.kind]);
  const [fanRootId, setFanRootId] = useState<string | null>(null);
  const [fanSearchOpen, setFanSearchOpen] = useState(false);
  const canAddRelatives = useHasPermission('family:create');
  // Who the fan is centred on: the person last recentred, else the one
  // selected, else the home person, else whoever has the most ancestors.
  // Only computed while the fan is open: the fallback walks every ancestor
  // line, which a phone would otherwise pay for on every tree load.
  const fanRoot = useMemo(() => {
    if (viewData.kind !== 'canvas' || chart !== 'fan') return null;
    const ids = new Set(viewData.treeData.persons.map((p) => p.id));
    for (const id of [fanRootId, selectedPerson?.id, readHomePerson()]) {
      if (id && ids.has(id)) return id;
    }
    const { treeData } = viewData;
    return defaultFanRoot({ ...treeData, persons: treeData.persons.filter((p) => !unlinked.has(p.id)) })?.id ?? null;
    // Selection only seeds the first root; later taps must not recentre.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewData, fanRootId, chart, unlinked]);

  const seeOnTree = useSeeOnTree();

  const handleToggleFilter = useCallback(
    (category: 'sex' | 'living', key: string) => {
      if (category === 'sex') {
        const all: TreeSexValue[] = ['M', 'F', 'U'];
        const k = key as TreeSexValue;
        const baseVisible = filters.sex.length === 0 ? all : filters.sex;
        const isVisible = baseVisible.includes(k);
        const nextVisible = isVisible
          ? baseVisible.filter((v) => v !== k)
          : [...baseVisible, k];
        void setFilters({ sex: nextVisible.length === all.length ? [] : nextVisible, page: 1 });
      } else {
        const all: TreeLivingValue[] = [...TREE_LIVING_VALUES];
        const k = key as TreeLivingValue;
        const baseVisible = filters.living.length === 0 ? all : filters.living;
        const isVisible = baseVisible.includes(k);
        const nextVisible = isVisible
          ? baseVisible.filter((v) => v !== k)
          : [...baseVisible, k];
        void setFilters({ living: nextVisible.length === all.length ? [] : nextVisible, page: 1 });
      }
    },
    [filters.sex, filters.living, setFilters],
  );

  const handleSortChange = useCallback(
    (sort: TreeSortKey, dir: TreeSortDir) => {
      void setFilters({ sort, dir, page: 1 });
    },
    [setFilters],
  );

  const handleHiddenColumnsChange = useCallback(
    (hide: TreeHidableColumn[]) => {
      void setFilters({ hide });
    },
    [setFilters],
  );

  const handleClearFilters = useCallback(() => {
    void setFilters({
      q: '',
      sex: [],
      living: [],
      topologyMode: 'all',
      topologyAnchor: '',
      validation: [],
      bornFrom: null,
      bornTo: null,
      diedFrom: null,
      diedTo: null,
      place: '',
      placeScope: 'birth',
      citations: 'any',
      hasProposals: false,
      complGte: null,
      page: 1,
    });
  }, [setFilters]);

  const handleToggleGaps = useCallback(() => {
    setShowGaps((v) => !v);
  }, []);

  const handleTogglePalette = useCallback(() => {
    setPaletteOpen((v) => !v);
  }, []);

  const handleSelectPerson = useCallback((person: PersonListItem | null) => {
    setSelectedPerson(person);
  }, []);

  const handleSelectPersonById = useCallback(
    (personId: string) => {
      if (viewData.kind === 'canvas') {
        const person = viewData.treeData.persons.find((p) => p.id === personId);
        if (person) setSelectedPerson(person);
      } else {
        const person = viewData.rows.find((p) => p.id === personId);
        if (person) setSelectedPerson(person);
      }
    },
    [viewData],
  );

  const handleSetTopologyAnchor = useCallback(
    (person: PersonListItem, mode: 'ancestors' | 'descendants' = 'ancestors') => {
      setSelectedPerson(person);
      void setFilters({
        topologyAnchor: person.id,
        topologyMode: mode,
        page: 1,
      });
    },
    [setFilters],
  );

  const handleFocusNode = useCallback(
    (personId: string) => {
      if (viewData.kind !== 'canvas') return;
      const person = viewData.treeData.persons.find((p) => p.id === personId);
      if (person) {
        setSelectedPerson(person);
        setRuntimeFocusId(personId);
        setFocusKey((k) => k + 1);
        if (chart === 'tree' && !showUnlinked && unlinked.has(personId)) setShowUnlinked(true);
        // The graph of unlinked people doesn't have them; the tree does.
        if (onlyUnlinked && !unlinked.has(personId)) switchTab('tree');
      }
    },
    [viewData, chart, showUnlinked, unlinked, setShowUnlinked, onlyUnlinked, switchTab],
  );

  // "View on tree" dispatcher. On canvas → runtime in-place focus (no URL push).
  // On table → URL push (server roundtrip). buildSeeOnTreeSearch clears the
  // topology anchor so the focused person is guaranteed visible.
  const handleSeeOnTree = useCallback(
    (personId: string) => {
      if (viewData.kind === 'canvas' && chart !== 'tree') {
        // From another chart: switch to the tree, opened on this person.
        setRuntimeFocusId(personId);
        setFocusKey((k) => k + 1);
        switchTab('tree', { showUnlinked: unlinked.has(personId) });
      } else if (viewData.kind === 'canvas') {
        handleFocusNode(personId);
      } else {
        seeOnTree(personId);
      }
    },
    [viewData.kind, handleFocusNode, seeOnTree, chart, switchTab, unlinked],
  );

  const clearSelection = useCallback(() => {
    setSelectedPerson(null);
  }, []);

  const dismissSidebar = useCallback(() => {
    if (sidebarOpen && !sidebarMobile) {
      setSidebarOpen(false);
    }
  }, [sidebarOpen, sidebarMobile, setSidebarOpen]);

  // ---------------------------------------------------------------------------
  // Table-mode infinite scroll: accumulate pages keyed by id; reset whenever
  // the URL filter signature changes (anything other than `page`).
  // ---------------------------------------------------------------------------
  const filterSignature = useMemo(() => {
    if (viewData.kind !== 'table') return '';
    return JSON.stringify({
      q: filters.q,
      sex: filters.sex,
      living: filters.living,
      sort: filters.sort,
      dir: filters.dir,
      topologyMode: filters.topologyMode,
      topologyAnchor: filters.topologyAnchor,
      validation: filters.validation,
      bornFrom: filters.bornFrom,
      bornTo: filters.bornTo,
      diedFrom: filters.diedFrom,
      diedTo: filters.diedTo,
      place: filters.place,
      placeScope: filters.placeScope,
      citations: filters.citations,
      hasProposals: filters.hasProposals,
      complGte: filters.complGte,
      unconfirmed: filters.unconfirmed,
    });
  }, [
    filters.q,
    filters.sex,
    filters.living,
    filters.sort,
    filters.dir,
    filters.topologyMode,
    filters.topologyAnchor,
    filters.validation,
    filters.bornFrom,
    filters.bornTo,
    filters.diedFrom,
    filters.diedTo,
    filters.place,
    filters.placeScope,
    filters.citations,
    filters.hasProposals,
    filters.complGte,
    filters.unconfirmed,
    viewData.kind,
  ]);

  const [accumulatedRows, setAccumulatedRows] = useState<TreePersonRow[]>(
    viewData.kind === 'table' ? viewData.rows : [],
  );
  const [accumulatedRels, setAccumulatedRels] = useState<TreeTableRelationships>(
    viewData.kind === 'table' ? viewData.relationships : { parents: {}, spouses: {} },
  );
  const lastFilterSigRef = useRef(filterSignature);

  useEffect(() => {
    if (viewData.kind !== 'table') return;
    const sigChanged = filterSignature !== lastFilterSigRef.current;
    lastFilterSigRef.current = filterSignature;
    if (sigChanged || filters.page === 1) {
      // Reset on filter change or first page. The setState calls here
      // intentionally synchronize local accumulator state with the upstream
      // URL-driven query result — this is the rule's documented "subscribe
      // to external state" case (the URL/server is the source of truth).
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setAccumulatedRows(viewData.rows);
      setAccumulatedRels(viewData.relationships);
      return;
    }
    // Append unique rows for subsequent pages.
    setAccumulatedRows((prev) => {
      const seen = new Set(prev.map((r) => r.id));
      const fresh = new Map(viewData.rows.map((r) => [r.id, r] as const));
      const next = prev.map((r) => fresh.get(r.id) ?? r);
      for (const row of viewData.rows) {
        if (!seen.has(row.id)) next.push(row);
      }
      return next;
    });
    setAccumulatedRels((prev) => ({
      parents: { ...prev.parents, ...viewData.relationships.parents },
      spouses: { ...prev.spouses, ...viewData.relationships.spouses },
    }));
  }, [viewData, filterSignature, filters.page]);

  // One "load more" per server response. The table's scroll effects re-run
  // on every render, and can call this again before the next page's rows
  // (or even the pending flag) arrive; each call used to queue another page
  // and React stopped the loop with "maximum update depth exceeded".
  const loadMoreRequestedFor = useRef<TreeViewData | null>(null);
  const handleLoadMore = useCallback(() => {
    if (viewData.kind !== 'table') return;
    if (!viewData.hasMore) return;
    if (isFilterPending) return;
    if (loadMoreRequestedFor.current === viewData) return;
    loadMoreRequestedFor.current = viewData;
    void setFilters({ page: filters.page + 1 });
  }, [viewData, filters.page, isFilterPending, setFilters]);

  // Detail-panel data shape: canvas mode passes the full graph; table mode
  // synthesizes a minimal "treeData-like" object so the panel still renders.
  const detailPanelTreeData: TreeData = useMemo(() => {
    if (viewData.kind === 'canvas') return viewData.treeData;
    return {
      persons: accumulatedRows,
      families: [],
      childLinks: [],
    };
  }, [viewData, accumulatedRows]);

  const emptyGraph = onlyUnlinked && viewData.kind === 'canvas' && unlinked.size === 0;

  // Hide palette in table view
  const showPalette = paletteOpen && view === 'canvas' && viewData.kind === 'canvas' && !isUnconfirmedChart(chart);

  return (
    // contain-size: the page's height comes from the layout (viewport minus
    // header and dock), never from its content. Without it the List view's
    // rows stretched the page, the table's scroll box grew to fit them all,
    // and the virtualizer saw every row as visible and kept loading pages.
    <TreePendingTabContext value={pendingTab}>
    <div
      // Set while the next view loads. The page dims only if that takes
      // longer than 200ms, so a quick switch doesn't flicker; it brightens
      // without a transition so the incoming view isn't captured dimmed.
      className="h-full min-w-0 overflow-hidden contain-size data-[pending]:cursor-progress data-[pending]:opacity-70 data-[pending]:transition-opacity data-[pending]:delay-200 data-[pending]:duration-200"
      data-pending={isViewPending ? '' : undefined}
      aria-busy={isViewPending || undefined}
    >
      {/* Desktop layout */}
      <div className="hidden h-full min-w-0 md:flex" onClick={dismissSidebar}>
        {showPalette && <PersonPalette onClose={() => setPaletteOpen(false)} />}

        <ViewTransition key={currentTab} enter={PANE_ENTER} exit={PANE_EXIT} default="none">
        {viewData.kind === 'canvas' && (chart === 'unconfirmed' || emptyGraph) ? (
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            <div className="flex h-[49px] shrink-0 items-center justify-between gap-2 border-b border-border bg-background px-4">
              <div className="flex items-center gap-1.5">
                <TreeViewToggle view={view} onSetView={setView} chart={chart} onSetChart={setChart} />
                <Separator orientation="vertical" className="mx-0.5 h-5" />
                <UnconfirmedViewSwitch chart={chart} onSetChart={setChart} />
              </div>
              <PeopleOnline persons={viewData.treeData.persons} onJump={handleSelectPersonById} />
            </div>
            {emptyGraph ? <UnconfirmedGraphEmpty treeData={viewData.treeData} /> : isDesktop ? (
              <TreeUnconfirmed
                treeData={viewData.treeData}
                proposals={viewData.proposedRelationships}
                ruledOut={viewData.ruledOut}
                selectedId={selectedPerson?.id ?? null}
                onSelect={handleSelectPersonById}
                onSeeOnTree={handleSeeOnTree}
              />
            ) : isDesktop === null ? <TreeTableBodySkeleton /> : null}
          </div>
        ) : viewData.kind === 'canvas' && chart === 'fan' ? (
          isDesktop ? (
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
              {/* Same 49px strip as the tree toolbar, so switching charts
                  doesn't move the page. */}
              <div className="flex h-[49px] shrink-0 items-center justify-between gap-2 border-b border-border bg-background px-4">
                <TreeViewToggle view={view} onSetView={setView} chart={chart} onSetChart={setChart} />
                <div className="flex items-center gap-1.5">
                  <PeopleOnline persons={viewData.treeData.persons} onJump={(id) => { setFanRootId(id); handleSelectPersonById(id); }} />
                  <TreeJumpSearch
                    persons={viewData.treeData.persons}
                    open={fanSearchOpen}
                    onOpenChange={setFanSearchOpen}
                    onJump={(id) => { setFanRootId(id); handleSelectPersonById(id); }}
                    homePersonId={null}
                    recentIds={[]}
                  />
                </div>
              </div>
              {fanRoot && (
                <TreeFanChart
                  desktop
                  treeData={viewData.treeData}
                  rootId={fanRoot}
                  onRootChange={setFanRootId}
                  selectedId={selectedPerson?.id ?? null}
                  onSelect={handleSelectPersonById}
                  canEdit={canAddRelatives}
                />
              )}
            </div>
          ) : isDesktop === null ? <TreeFanSkeleton /> : null
        ) : viewData.kind === 'canvas' ? (
          isDesktop ? (<TreeCanvas
            treeData={viewData.treeData}
            defaultLayout={viewData.defaultLayout}
            layoutMemory={layoutMemory}
            proposedRelationships={viewData.proposedRelationships}
            focusPersonId={canvasFocusId}
            focusKey={focusKey}
            paletteOpen={paletteOpen}
            onTogglePalette={handleTogglePalette}
            onSelectPerson={handleSelectPerson}
            view={view}
            onSetView={setView}
            onSetChart={setChart}
            chart={chart}
            note={canvasNote}
            isMobile={false}
            showGaps={showGaps}
            onShowGapsChange={setShowGaps}
            onFocusPerson={handleFocusNode}
            onSetTopologyAnchor={handleSetTopologyAnchor}
            shownIds={shownIds}
            unconfirmed={onlyUnlinked ? undefined : unconfirmedToggle}
            activeHighlightSurname={activeHighlightSurname}
            onHighlightSurnameChange={handleHighlightSurnameChange}
            highlightStyle={surnameHighlightStyle}
            onHighlightStyleChange={handleSurnameHighlightStyleChange}
          />) : isDesktop === null ? <TreeCanvasSkeleton /> : null
        ) : (
          <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
            <TreeTableToolbar
              people={<PeopleOnline persons={accumulatedRows} onJump={handleSelectPersonById} />}
              view={view}
              onSetView={setView}
              onSetChart={setChart}
              showGaps={showGaps}
              onToggleGaps={handleToggleGaps}
              topologyMode={topologyMode}
              onTopologyModeChange={setTopologyMode}
              topologyReferenceName={topologyReferenceName}
              density={density}
              onDensityChange={handleDensityChange}
              hiddenColumns={filters.hide}
              onHiddenColumnsChange={handleHiddenColumnsChange}
              unconfirmed={unconfirmedToggle}
            />
            <div className="flex flex-1 min-h-0 min-w-0">
              <TreeSidebarClient yearBounds={viewData.yearBounds} />
              <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
                <div
                  className={`flex-1 flex flex-col min-h-0 p-4 gap-3 ${
                    isFilterPending ? 'motion-safe:opacity-50 motion-safe:transition-opacity' : ''
                  }`}
                  aria-busy={isFilterPending}
                >
                  <TreeActiveFilters topologyReferenceName={topologyReferenceName} />
                  <div className="flex-1 min-h-0">
                    {isDesktop ? (
                      <TreeTable
                        rows={accumulatedRows}
                        total={viewData.total}
                        relationships={accumulatedRels}
                        onSelectPerson={handleSelectPersonById}
                        onSetTopologyAnchor={handleSetTopologyAnchor}
                        onSeeOnTree={handleSeeOnTree}
                        sort={filters.sort}
                        dir={filters.dir}
                        onSortChange={handleSortChange}
                        density={density}
                        hiddenColumns={filters.hide}
                        onClearFilters={handleClearFilters}
                        isFiltered={
                          !!filters.q ||
                          filters.sex.length > 0 ||
                          filters.living.length > 0 ||
                          filters.topologyMode !== 'all' ||
                          filters.validation.length > 0 ||
                          filters.bornFrom !== null ||
                          filters.bornTo !== null ||
                          filters.diedFrom !== null ||
                          filters.diedTo !== null ||
                          filters.place.trim() !== '' ||
                          filters.citations !== 'any' ||
                          filters.hasProposals ||
                          filters.complGte !== null
                        }
                        selectedPersonId={selectedPerson?.id ?? null}
                        onLoadMore={handleLoadMore}
                        hasMore={viewData.hasMore}
                        isAppending={isFilterPending && filters.page > 1}
                      />
                    ) : isDesktop === null ? <TreeTableBodySkeleton inset={false} /> : null}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
        </ViewTransition>

        {selectedPerson && (
          <TreeDetailPanel
            person={selectedPerson}
            treeData={detailPanelTreeData}
            onClose={clearSelection}
            onFocusNode={handleFocusNode}
            onSeeOnTree={handleSeeOnTree}
          />
        )}
      </div>

      {/* Mobile layout */}
      <div className="flex h-full flex-col md:hidden">
        <ViewTransition key={currentTab} enter={PANE_ENTER} exit={PANE_EXIT} default="none">
        {viewData.kind === 'canvas' && (chart === 'unconfirmed' || emptyGraph) ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <MobileViewBar
              people={<PeopleOnline variant="mobile" persons={viewData.treeData.persons} onJump={handleSelectPersonById} />}
              view={view}
              onSetView={setView}
              chart={chart}
              onSetChart={setChart}
              filterState={filterState}
              onToggleFilter={handleToggleFilter}
              showGaps={showGaps}
              onToggleGaps={handleToggleGaps}
              topologyMode={topologyMode}
              onTopologyModeChange={setTopologyMode}
              topologyReferenceName={topologyReferenceName}
            />
            <UnconfirmedViewSwitch mobile chart={chart} onSetChart={setChart} />
            {emptyGraph ? <UnconfirmedGraphEmpty treeData={viewData.treeData} /> : isDesktop === false ? (
              <TreeUnconfirmed
                treeData={viewData.treeData}
                proposals={viewData.proposedRelationships}
                ruledOut={viewData.ruledOut}
                selectedId={selectedPerson?.id ?? null}
                onSelect={handleSelectPersonById}
                onSeeOnTree={handleSeeOnTree}
              />
            ) : isDesktop === null ? <TreeTableBodySkeleton /> : null}
          </div>
        ) : viewData.kind === 'canvas' ? (
          chart === 'fan' && isDesktop === null ? <TreeFanSkeleton /> : isDesktop === false && chart === 'fan' ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <MobileViewBar
                people={<PeopleOnline variant="mobile" persons={viewData.treeData.persons} onJump={(id) => { setFanRootId(id); handleSelectPersonById(id); }} />}
                view={view}
                onSetView={setView}
                chart={chart}
                onSetChart={setChart}
                search={
                  <TreeJumpSearch
                    variant="mobile"
                    persons={viewData.treeData.persons}
                    open={fanSearchOpen}
                    onOpenChange={setFanSearchOpen}
                    onJump={(id) => { setFanRootId(id); handleSelectPersonById(id); }}
                    homePersonId={null}
                    recentIds={[]}
                  />
                }
                filterState={filterState}
                onToggleFilter={handleToggleFilter}
                showGaps={showGaps}
                onToggleGaps={handleToggleGaps}
                topologyMode={topologyMode}
                onTopologyModeChange={setTopologyMode}
                topologyReferenceName={topologyReferenceName}
              />
              {fanRoot && (
                <TreeFanChart
                  treeData={viewData.treeData}
                  rootId={fanRoot}
                  onRootChange={setFanRootId}
                  selectedId={selectedPerson?.id ?? null}
                  onSelect={handleSelectPersonById}
                  canEdit={canAddRelatives}
                />
              )}
            </div>
          ) : isDesktop === false ? (
            <Suspense fallback={<TreeCanvasSkeleton />}>
              <PhoneLayoutGate source={phoneLayoutSource} treeData={viewData.treeData}>
                {(phoneLayout) => (
                  <TreeCanvas
                    treeData={viewData.treeData}
                    defaultLayout={viewData.defaultLayout}
                    layoutMemory={layoutMemory}
                    phoneLayout={phoneLayout}
                    proposedRelationships={viewData.proposedRelationships}
                    focusPersonId={canvasFocusId}
                    focusKey={focusKey}
                    paletteOpen={false}
                    onTogglePalette={handleTogglePalette}
                    onSelectPerson={handleSelectPerson}
                    view={view}
                    onSetView={setView}
                    chart={chart}
                    isMobile
                    detailSnap={selectedPerson ? detailSnap : null}
                    showGaps={showGaps}
                    onShowGapsChange={setShowGaps}
                    onFocusPerson={handleFocusNode}
                    onSetTopologyAnchor={handleSetTopologyAnchor}
                    shownIds={shownIds}
                    unconfirmed={onlyUnlinked ? undefined : unconfirmedToggle}
                    activeHighlightSurname={activeHighlightSurname}
                    onHighlightSurnameChange={handleHighlightSurnameChange}
                    highlightStyle={surnameHighlightStyle}
                    onHighlightStyleChange={handleSurnameHighlightStyleChange}
                    mobileToolbarSlot={(canvasActions) => (
                      <>
                        <MobileViewBar
                          people={<PeopleOnline variant="mobile" persons={viewData.treeData.persons} onJump={handleFocusNode} />}
                          view={view}
                          onSetView={setView}
                          chart={chart}
                          onSetChart={setChart}
                          search={canvasActions.search}
                          filterState={filterState}
                          onToggleFilter={handleToggleFilter}
                          showGaps={showGaps}
                          onToggleGaps={handleToggleGaps}
                          topologyMode={lineageApplies ? topologyMode : 'all'}
                          onTopologyModeChange={setTopologyMode}
                          topologyReferenceName={topologyReferenceName}
                          density={density}
                          onDensityChange={handleDensityChange}
                          unconfirmed={canvasActions.unconfirmed}
                          extraMenuItems={
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem onSelect={canvasActions.onOpenGroups}>
                                <Layers className="mr-2 size-4" />
                                {tGroups('title')}
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={canvasActions.onAutoLayout}>
                                <LayoutGrid className="mr-2 size-4" />
                                {tMobileMenu('autoLayout')}
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem onSelect={canvasActions.onExportPng}>
                                <Download className="mr-2 size-4" />
                                {tMobileMenu('exportPng')}
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={canvasActions.onExportSvg}>
                                <Download className="mr-2 size-4" />
                                {tMobileMenu('exportSvg')}
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={canvasActions.onExportPdf}>
                                <Download className="mr-2 size-4" />
                                {tMobileMenu('exportPdf')}
                              </DropdownMenuItem>
                            </>
                          }
                        />
                        {onlyUnlinked && <UnconfirmedViewSwitch mobile chart={chart} onSetChart={setChart} />}
                      </>
                    )}
                  />
                )}
              </PhoneLayoutGate>
            </Suspense>
          ) : isDesktop === null ? <TreeCanvasSkeleton /> : null
        ) : (
          <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
            <MobileViewBar
              people={<PeopleOnline variant="mobile" persons={accumulatedRows} onJump={handleSelectPersonById} />}
              view={view}
              onSetView={setView}
              chart={chart}
              onSetChart={setChart}
              search={<TreeListSearch />}
              filterState={filterState}
              onToggleFilter={handleToggleFilter}
              showGaps={showGaps}
              onToggleGaps={handleToggleGaps}
              topologyMode={topologyMode}
              onTopologyModeChange={setTopologyMode}
              topologyReferenceName={topologyReferenceName}
              density={density}
              onDensityChange={handleDensityChange}
              yearBounds={viewData.yearBounds}
              unconfirmed={unconfirmedToggle}
            />
            <div
              className={`flex-1 flex flex-col min-h-0 p-3 gap-2 ${
                isFilterPending ? 'motion-safe:opacity-50 motion-safe:transition-opacity' : ''
              }`}
              aria-busy={isFilterPending}
            >
              <TreeActiveFilters topologyReferenceName={topologyReferenceName} />
              <div className="flex-1 min-h-0">
                {isDesktop === false ? (
                  <TreeTable
                    rows={accumulatedRows}
                    total={viewData.total}
                    relationships={accumulatedRels}
                    onSelectPerson={handleSelectPersonById}
                    onSetTopologyAnchor={handleSetTopologyAnchor}
                    onSeeOnTree={handleSeeOnTree}
                    sort={filters.sort}
                    dir={filters.dir}
                    onSortChange={handleSortChange}
                    density={density}
                    hiddenColumns={filters.hide}
                    onClearFilters={handleClearFilters}
                    isFiltered={
                      !!filters.q ||
                      filters.sex.length > 0 ||
                      filters.living.length > 0 ||
                      filters.topologyMode !== 'all' ||
                      filters.validation.length > 0 ||
                      filters.bornFrom !== null ||
                      filters.bornTo !== null ||
                      filters.diedFrom !== null ||
                      filters.diedTo !== null ||
                      filters.place.trim() !== '' ||
                      filters.citations !== 'any' ||
                      filters.hasProposals ||
                      filters.complGte !== null
                    }
                    selectedPersonId={selectedPerson?.id ?? null}
                    onLoadMore={handleLoadMore}
                    hasMore={viewData.hasMore}
                    isAppending={isFilterPending && filters.page > 1}
                  />
                ) : isDesktop === null ? <TreeTableBodySkeleton inset={false} /> : null}
              </div>
            </div>
          </div>
        )}
        </ViewTransition>
        <MobileDetailSheet
          person={sidebarMobile ? selectedPerson : null}
          treeData={detailPanelTreeData}
          onClose={clearSelection}
          onFocusNode={handleFocusNode}
          onSeeOnTree={handleSeeOnTree}
          snap={detailSnap}
          setSnap={setDetailSnap}
          onCentreFan={chart === 'fan' && viewData.kind === 'canvas' ? (id) => { setFanRootId(id); setDetailSnap(0.35); } : undefined}
        />
      </div>

    </div>
    </TreePendingTabContext>
  );
}
