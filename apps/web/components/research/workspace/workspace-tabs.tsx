'use client';

import { useSearchParams, useRouter, usePathname } from 'next/navigation';
import { useCallback, useMemo, useRef, useState, useEffect } from 'react';
import {
  LayoutGrid,
  Table2,
  GitCompareArrows,
  Clock,
  PenTool,
  BookOpen,
  BookmarkPlus,
  FileText,
  Layers,
  UserPen,
  BookMarked,
  ChevronsUpDown,
  Check,
  type LucideIcon,
} from 'lucide-react';
import { hasPermission } from '@ancstra/auth/permissions';
import type { Permission } from '@ancstra/auth';
import type { ExperimentalFeatureKey } from '@ancstra/auth/experimental';
import { useExperimentalFeatures } from '@/hooks/use-experimental-features';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import { useEffectiveMembership } from '@/lib/auth/use-has-permission';

export type WorkspaceView =
  | 'record'
  | 'timeline'
  | 'conflicts'
  | 'research-log'  // Bundle E 2026-05-26
  | 'board'
  | 'matrix'
  | 'factsheets'
  | 'hints'
  | 'canvas'
  | 'proof'
  | 'biography';

interface TabDef {
  value: WorkspaceView;
  label: string;
  icon: LucideIcon;
  description: string;
  /** Required permission to see this tab. Omitted = visible to anyone with a membership. */
  permission?: Permission;
  /**
   * Required experimental feature flag. When set, the tab is hidden unless the
   * platform policy + user's master switch + per-feature override all allow.
   * AND'd with the permission check.
   */
  experimentalFeature?: ExperimentalFeatureKey;
  /** Part of the research preview: hidden until the user turns it on in Labs. */
  researchPreview?: true;
}

interface TabGroup {
  label: string;
  tabs: TabDef[];
}

const TAB_GROUPS: TabGroup[] = [
  {
    label: 'Core',
    tabs: [
      // Record/Timeline/Conflicts are read-only views available to anyone who
      // can see the person — viewer included. Edit affordances inside the
      // Record tab are gated separately by their own server checks.
      { value: 'record',       label: 'Record',       icon: UserPen,          description: 'Vital information & family' },
      { value: 'timeline',     label: 'Timeline',     icon: Clock,            description: 'Chronological events' },
      { value: 'conflicts',    label: 'Conflicts',    icon: GitCompareArrows, description: 'Contradicting facts' },
      // Bundle E 2026-05-26: F1 + F2 — search-attempts log. No permission
      // clause — visible to all roles (viewer+). AI-research gating lives on
      // the write endpoints, not the read surface.
      { value: 'research-log', label: 'Research log', icon: BookmarkPlus,     description: 'Search attempts and negative results', researchPreview: true },
    ],
  },
  {
    label: 'Research',
    // Entire group requires ai:research — viewer / editor-without-AI / lensed
    // viewer all see no Research-group tabs at all.
    tabs: [
      { value: 'board',      label: 'Board',      icon: LayoutGrid, description: 'Sources & fact extraction', permission: 'ai:research', researchPreview: true },
      { value: 'matrix',     label: 'Matrix',     icon: Table2,     description: 'Fact-by-source comparison',  permission: 'ai:research', researchPreview: true },
      { value: 'factsheets', label: 'Factsheets', icon: Layers,     description: 'Organized fact collections', permission: 'ai:research', researchPreview: true },
      { value: 'hints',      label: 'Hints',      icon: BookOpen,   description: 'AI-matched candidates',      permission: 'ai:research', researchPreview: true },
      { value: 'canvas',     label: 'Canvas',     icon: PenTool,    description: 'Visual evidence map',        permission: 'ai:research', researchPreview: true },
    ],
  },
  {
    label: 'Output',
    tabs: [
      { value: 'proof',      label: 'Proof',      icon: FileText,   description: 'Proof statement builder', permission: 'ai:research', researchPreview: true },
      { value: 'biography',  label: 'Biography',  icon: BookMarked, description: 'AI-generated narrative',   permission: 'ai:research', experimentalFeature: 'biography', researchPreview: true },
    ],
  },
];

/**
 * Visible tab list for the current effective (lens-aware) role. Tabs without
 * a `permission` are always visible. Empty group labels are dropped so the
 * UI doesn't render orphan headers when every research tab is hidden.
 */
export function useVisibleWorkspaceTabs(): {
  groups: TabGroup[];
  allTabs: TabDef[];
  isVisible: (view: WorkspaceView) => boolean;
} {
  const membership = useEffectiveMembership();
  const role = membership?.role ?? null;
  const { isEnabled: isExperimentalEnabled, isPreviewEnabled } = useExperimentalFeatures();
  const researchOn = isPreviewEnabled('research');
  return useMemo(() => {
    const groups = TAB_GROUPS.map((g) => ({
      ...g,
      tabs: g.tabs.filter((t) => {
        if (t.permission && (role === null || !hasPermission(role, t.permission))) return false;
        if (t.experimentalFeature && !isExperimentalEnabled(t.experimentalFeature)) return false;
        if (t.researchPreview && !researchOn) return false;
        return true;
      }),
    })).filter((g) => g.tabs.length > 0);
    const allTabs = groups.flatMap((g) => g.tabs);
    const visibleSet = new Set(allTabs.map((t) => t.value));
    return {
      groups,
      allTabs,
      isVisible: (view: WorkspaceView) => visibleSet.has(view),
    };
  }, [role, isExperimentalEnabled, researchOn]);
}

/** The 5 tabs shown inline on mobile (Bundle E adds research-log). */
const PRIMARY_TAB_VALUES: Set<WorkspaceView> = new Set([
  'record', 'timeline', 'board', 'conflicts', 'research-log',
]);

interface WorkspaceTabsProps {
  conflictCount?: number;
  hintCount?: number;
  factsheetCount?: number;
  // Bundle E 2026-05-26: Research log tab badge.
  searchAttemptCount?: number;
}

interface IndicatorState {
  left: number;
  width: number;
}

function getBadge(
  value: WorkspaceView,
  conflictCount: number,
  hintCount: number,
  factsheetCount: number,
  searchAttemptCount: number,
) {
  if (value === 'conflicts' && conflictCount > 0) {
    return (
      <Badge
        variant="destructive"
        className={cn('ml-1 h-4 min-w-4 px-1 text-[10px]', conflictCount > 0 && 'motion-safe:animate-subtle-pulse')}
      >
        {conflictCount}
      </Badge>
    );
  }
  if (value === 'hints' && hintCount > 0) {
    return (
      <Badge className="ml-1 h-4 min-w-4 px-1 text-[10px] bg-status-info-bg text-status-info-text">
        {hintCount}
      </Badge>
    );
  }
  if (value === 'factsheets' && factsheetCount > 0) {
    return (
      <Badge className="ml-1 h-4 min-w-4 px-1 text-[10px] bg-muted text-muted-foreground">
        {factsheetCount}
      </Badge>
    );
  }
  // Bundle E 2026-05-26: research-log count badge. Muted variant — log is
  // passive information, not a pending action queue.
  if (value === 'research-log' && searchAttemptCount > 0) {
    return (
      <Badge className="ml-1 h-4 min-w-4 px-1 text-[10px] bg-muted text-muted-foreground">
        {searchAttemptCount}
      </Badge>
    );
  }
  return null;
}

export function WorkspaceTabs({
  conflictCount = 0,
  hintCount = 0,
  factsheetCount = 0,
  searchAttemptCount = 0,
}: WorkspaceTabsProps) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { groups: visibleGroups, allTabs: visibleAllTabs, isVisible } = useVisibleWorkspaceTabs();

  const scrollRef = useRef<HTMLDivElement>(null);
  const tabRefsMap = useRef<Map<WorkspaceView, HTMLButtonElement>>(new Map());
  const [indicator, setIndicator] = useState<IndicatorState>({ left: 0, width: 0 });
  const [sheetOpen, setSheetOpen] = useState(false);

  // If a deep-linked view is hidden under the user's effective role (e.g. an
  // admin lensed-down to viewer hits /persons/[id]?view=hints), fall back to
  // record so the URL and UI stay coherent. Server enforces too.
  const requestedView = (searchParams.get('view') as WorkspaceView) || 'record';
  const activeView: WorkspaceView = isVisible(requestedView) ? requestedView : 'record';

  const setView = useCallback(
    (view: WorkspaceView) => {
      const params = new URLSearchParams(searchParams.toString());
      if (view === 'record') {
        params.delete('view');
      } else {
        params.set('view', view);
      }
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname);
    },
    [searchParams, router, pathname],
  );

  // Register a tab button ref in the map
  const setTabRef = useCallback(
    (value: WorkspaceView) => (el: HTMLButtonElement | null) => {
      if (el) {
        tabRefsMap.current.set(value, el);
      } else {
        tabRefsMap.current.delete(value);
      }
    },
    [],
  );

  // Recalculate the sliding indicator position
  const updateIndicator = useCallback(() => {
    const btn = tabRefsMap.current.get(activeView);
    const container = scrollRef.current;
    if (!btn || !container) return;
    setIndicator({
      left: btn.offsetLeft,
      width: btn.offsetWidth,
    });
  }, [activeView]);

  // Update indicator whenever activeView changes or container resizes
  useEffect(() => {
    updateIndicator();
  }, [updateIndicator]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(updateIndicator);
    observer.observe(el);
    return () => observer.disconnect();
  }, [updateIndicator]);

  // Arrow key navigation
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const currentIndex = visibleAllTabs.findIndex((t) => t.value === activeView);
      if (e.key === 'ArrowRight' && currentIndex < visibleAllTabs.length - 1) {
        e.preventDefault();
        setView(visibleAllTabs[currentIndex + 1].value);
      } else if (e.key === 'ArrowLeft' && currentIndex > 0) {
        e.preventDefault();
        setView(visibleAllTabs[currentIndex - 1].value);
      }
    },
    [activeView, setView, visibleAllTabs],
  );

  // Mobile inline tabs: primary 4 (intersected with visible) + active tab if not in primary set
  const mobileTabs = visibleAllTabs.filter(
    (t) => PRIMARY_TAB_VALUES.has(t.value) || t.value === activeView,
  );

  return (
    <>
      {/* ── Desktop: grouped horizontal scroll tabs with sliding indicator ── */}
      <div className="relative border-b border-border hidden md:block">
        <div
          ref={scrollRef}
          role="tablist"
          aria-label="Workspace views"
          onKeyDown={handleKeyDown}
          className="relative flex gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {visibleGroups.map((group, groupIndex) => (
            <div key={group.label} className="contents">
              {/* Divider between groups */}
              {groupIndex > 0 && (
                <div className="flex items-center mx-4" aria-hidden="true">
                  <div className="w-px self-stretch border-r border-border/50 my-1.5" />
                </div>
              )}

              {group.tabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeView === tab.value;
                const tabIndex = visibleAllTabs.findIndex((t) => t.value === tab.value);
                const shortcut = tabIndex < 9 ? `Ctrl+${tabIndex + 1}` : undefined;

                return (
                  <Tooltip key={tab.value}>
                    <TooltipTrigger asChild>
                      <button
                        ref={setTabRef(tab.value)}
                        role="tab"
                        aria-selected={isActive}
                        tabIndex={isActive ? 0 : -1}
                        onClick={() => setView(tab.value)}
                        className={cn(
                          'relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-2',
                          'text-sm font-medium rounded-md',
                          'transition-all duration-150',
                          'hover:bg-muted/50 active:scale-[0.98]',
                          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          isActive ? 'text-foreground' : 'text-muted-foreground',
                        )}
                      >
                        <Icon className="size-3.5" />
                        {tab.label}
                        {getBadge(tab.value, conflictCount, hintCount, factsheetCount, searchAttemptCount)}
                      </button>
                    </TooltipTrigger>
                    {shortcut && (
                      <TooltipContent side="bottom" className="text-xs">
                        {tab.description} <kbd className="ml-1.5 rounded bg-muted px-1 py-0.5 text-[10px] font-mono text-muted-foreground">{shortcut}</kbd>
                      </TooltipContent>
                    )}
                  </Tooltip>
                );
              })}
            </div>
          ))}

          {/* Sliding active indicator */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 h-[2.5px] rounded-full bg-primary transition-all duration-200 ease-out"
            style={{ left: indicator.left, width: indicator.width }}
          />
        </div>
      </div>

      {/* ── Mobile: inline primary tabs + More sheet ── */}
      <div className="border-b border-border md:hidden">
        <div
          role="tablist"
          aria-label="Workspace views"
          className="relative flex items-center overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {mobileTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeView === tab.value;

            return (
              <button
                key={tab.value}
                role="tab"
                aria-selected={isActive}
                tabIndex={isActive ? 0 : -1}
                onClick={() => setView(tab.value)}
                className={cn(
                  'relative inline-flex shrink-0 items-center gap-1 whitespace-nowrap px-3 py-2.5',
                  'text-sm font-medium rounded-md',
                  'transition-all duration-150',
                  'hover:bg-muted/50 active:scale-[0.98]',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  isActive
                    ? 'text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-[2.5px] after:rounded-full after:bg-primary'
                    : 'text-muted-foreground',
                )}
              >
                <Icon className="size-3.5" />
                {tab.label}
                {getBadge(tab.value, conflictCount, hintCount, factsheetCount, searchAttemptCount)}
              </button>
            );
          })}

          {/* More button */}
          <button
            onClick={() => setSheetOpen(true)}
            className={cn(
              'relative inline-flex shrink-0 items-center gap-1 whitespace-nowrap px-3 py-2.5',
              'text-sm font-medium rounded-md',
              'transition-all duration-150',
              'text-muted-foreground hover:bg-muted/50 hover:text-foreground active:scale-[0.98]',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            )}
          >
            <ChevronsUpDown className="size-3.5" />
            More
          </button>
        </div>
      </div>

      {/* ── Mobile: all-tabs sheet with group headings ── */}
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side="bottom" className="max-h-[85dvh]">
          <SheetHeader>
            <SheetTitle>All Views</SheetTitle>
            <SheetDescription className="sr-only">
              Select a workspace view
            </SheetDescription>
          </SheetHeader>

          <div className="overflow-y-auto pb-4">
            {visibleGroups.map((group) => (
              <div key={group.label}>
                <p className="px-3 pt-3 pb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {group.label}
                </p>

                <div className="grid gap-0.5">
                  {group.tabs.map((tab) => {
                    const Icon = tab.icon;
                    const isActive = activeView === tab.value;

                    return (
                      <button
                        key={tab.value}
                        onClick={() => {
                          setView(tab.value);
                          setSheetOpen(false);
                        }}
                        className={cn(
                          'flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors min-h-[44px]',
                          isActive
                            ? 'bg-accent text-accent-foreground font-medium'
                            : 'text-foreground hover:bg-muted',
                        )}
                      >
                        <Icon className="size-4 shrink-0" />
                        <span className="flex-1 text-left">
                          <span className="block">{tab.label}</span>
                          <span className="block text-xs font-normal text-muted-foreground">
                            {tab.description}
                          </span>
                        </span>
                        {getBadge(tab.value, conflictCount, hintCount, factsheetCount, searchAttemptCount)}
                        {isActive && <Check className="size-4 shrink-0 text-primary" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
