'use client';

import { useContext, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuSeparator,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuLabel,
} from '@/components/ui/dropdown-menu';
import type { TopologyMode } from './topology-toggle';
import { EllipsisVertical, BarChart3, ChevronDown, CircleDashed, List, Network, Rainbow } from 'lucide-react';
import { TreeViewToggle } from './tree-view-toggle';
import { TreePendingTabContext, isUnconfirmedChart, type TreeChart, type TreeTab } from './tree-view-switch';
import type { UnconfirmedToggleProps } from './unconfirmed-toggle';
import { TreeMobileFiltersDrawer } from './tree-mobile-filters-drawer';
import type { FilterState } from './tree-utils';
import type { TreeDensity } from '@/lib/tree/search-params';
import type { TreeYearBounds } from '@/lib/persons/year-bounds';

type ViewKey = Exclude<TreeTab, 'unconfirmed-graph'>;
const VIEW_KEYS: readonly ViewKey[] = ['tree', 'fan', 'list', 'unconfirmed'];
const VIEW_ICONS: Record<ViewKey, typeof List> = { tree: Network, fan: Rainbow, list: List, unconfirmed: CircleDashed };

interface MobileViewBarProps {
  view: 'canvas' | 'table';
  onSetView: (v: 'canvas' | 'table') => void;
  filterState: FilterState;
  onToggleFilter: (category: 'sex' | 'living', key: string) => void;
  showGaps: boolean;
  onToggleGaps: () => void;
  topologyMode: TopologyMode;
  onTopologyModeChange: (mode: TopologyMode) => void;
  topologyReferenceName: string | null;
  /** Density (table view only). */
  density?: TreeDensity;
  onDensityChange?: (next: TreeDensity) => void;
  /** Year bounds for the year-range slider (table view only). */
  yearBounds?: TreeYearBounds;
  /** Render prop for view-specific overflow items (auto layout, export, etc.) */
  extraMenuItems?: ReactNode;
  /** Person search (canvas view). Replaces the page title, which the
   *  bottom navigation already states. */
  search?: ReactNode;
  /** Who else has the tree open. */
  people?: ReactNode;
  /** Phones: which chart the canvas view shows. When given, the bar offers
   *  every view from one current-view menu instead of Canvas / Table. */
  chart?: TreeChart;
  onSetChart?: (chart: TreeChart) => void;
  /** Shows or hides unconfirmed people without a link to the family. */
  unconfirmed?: UnconfirmedToggleProps;
}

export function MobileViewBar({
  view,
  onSetView,
  filterState,
  onToggleFilter,
  showGaps,
  onToggleGaps,
  topologyMode,
  onTopologyModeChange,
  topologyReferenceName,
  density,
  onDensityChange,
  yearBounds,
  extraMenuItems,
  search,
  people,
  chart,
  onSetChart,
  unconfirmed,
}: MobileViewBarProps) {
  const tViews = useTranslations('tree.mobileViews');
  const tMobile = useTranslations('tree.mobile');
  const tMenu = useTranslations('tree.mobile.viewBarMenu');
  const tUnconfirmed = useTranslations('tree.unconfirmed');
  const tToolbarMenu = useTranslations('tree.mobile.toolbarMenu');
  const tSex = useTranslations('tree.toolbar.sex');
  const tLiving = useTranslations('tree.toolbar.living');
  const hasActiveFilter =
    !filterState.sex.M ||
    !filterState.sex.F ||
    !filterState.sex.U ||
    !filterState.living.living ||
    !filterState.living.deceased ||
    !filterState.living.unknown ||
    showGaps ||
    topologyMode !== 'all';

  // While a switch is loading, mark the picked view, not the one on screen.
  const pendingTab = useContext(TreePendingTabContext);
  // Phones show the current view in one button and the others in its menu,
  // which leaves the search field room for long labels ("Древо", "Список").
  const currentTab: TreeTab = pendingTab ?? (view === 'table' ? 'list' : (chart ?? 'tree'));
  const currentView = isUnconfirmedChart(currentTab) ? 'unconfirmed' : (currentTab as ViewKey);
  const CurrentIcon = VIEW_ICONS[currentView];

  return (
    <div className="flex h-12 items-center gap-1.5 border-b bg-background px-2 shrink-0">
      {search ?? <span className="flex-1 truncate text-sm font-semibold px-1">{tMobile('title')}</span>}

      {people}

      {onSetChart ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              className="h-10 shrink-0 gap-1.5 rounded-lg bg-muted px-2.5 text-xs font-medium"
              aria-label={`${tViews('label')}: ${tViews(currentView)}`}
            >
              <CurrentIcon className="size-4" aria-hidden />
              {tViews(currentView)}
              <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-40">
            <DropdownMenuRadioGroup
              value={currentView}
              onValueChange={(v) => {
                if (v === currentView) return;
                if (v === 'list') onSetView('table');
                else onSetChart(v as TreeChart);
              }}
            >
              {VIEW_KEYS.map((k) => {
                const Icon = VIEW_ICONS[k];
                return (
                  <DropdownMenuRadioItem key={k} value={k} className="min-h-11">
                    <Icon className="mr-2 size-4" aria-hidden />
                    {tViews(k)}
                  </DropdownMenuRadioItem>
                );
              })}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <TreeViewToggle view={view} onSetView={onSetView} />
      )}

      {view === 'table' && yearBounds && (
        <TreeMobileFiltersDrawer yearBounds={yearBounds} />
      )}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-10 relative"
            aria-label={tMobile('moreOptions')}
          >
            <EllipsisVertical className="size-4" />
            {hasActiveFilter && (
              <span className="absolute right-1 top-1 size-1.5 rounded-full bg-primary" />
            )}
          </Button>
        </DropdownMenuTrigger>

        <DropdownMenuContent align="end" className="min-w-48">
          {unconfirmed && unconfirmed.count > 0 && (
            <>
              <DropdownMenuCheckboxItem checked={unconfirmed.shown} onCheckedChange={unconfirmed.onChange}>
                {tUnconfirmed('menuShow', { count: unconfirmed.count })}
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
            </>
          )}
          {/* Sex filters */}
          <DropdownMenuCheckboxItem
            checked={filterState.sex.M}
            onCheckedChange={() => onToggleFilter('sex', 'M')}
          >
            {tSex('M')}
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            checked={filterState.sex.F}
            onCheckedChange={() => onToggleFilter('sex', 'F')}
          >
            {tSex('F')}
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            checked={filterState.sex.U}
            onCheckedChange={() => onToggleFilter('sex', 'U')}
          >
            {tSex('U')}
          </DropdownMenuCheckboxItem>

          <DropdownMenuSeparator />

          {/* Living filters */}
          <DropdownMenuCheckboxItem
            checked={filterState.living.living}
            onCheckedChange={() => onToggleFilter('living', 'living')}
          >
            {tLiving('living')}
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            checked={filterState.living.deceased}
            onCheckedChange={() => onToggleFilter('living', 'deceased')}
          >
            {tLiving('deceased')}
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            checked={filterState.living.unknown}
            onCheckedChange={() => onToggleFilter('living', 'unknown')}
          >
            {tLiving('unknown')}
          </DropdownMenuCheckboxItem>

          <DropdownMenuSeparator />

          <DropdownMenuLabel className="text-xs text-muted-foreground">
            {topologyReferenceName
              ? tMenu('topologyLabelWithName', { name: topologyReferenceName })
              : tMenu('topologyLabelEmpty')}
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={topologyMode}
            onValueChange={(v) => onTopologyModeChange(v as TopologyMode)}
          >
            <DropdownMenuRadioItem value="all">{tMenu('topologyAll')}</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="ancestors" disabled={!topologyReferenceName}>
              {tMenu('topologyAncestors')}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="descendants" disabled={!topologyReferenceName}>
              {tMenu('topologyDescendants')}
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>

          <DropdownMenuSeparator />

          {/* Data quality toggle */}
          <DropdownMenuCheckboxItem checked={showGaps} onCheckedChange={onToggleGaps}>
            <BarChart3 className="mr-2 size-4" />
            {tToolbarMenu('dataQuality')}
          </DropdownMenuCheckboxItem>

          {/* Density (table view only) */}
          {view === 'table' && onDensityChange && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs text-muted-foreground">
                {tMenu('rowDensityLabel')}
              </DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={density ?? 'compact'}
                onValueChange={(v) => onDensityChange(v as TreeDensity)}
              >
                <DropdownMenuRadioItem value="compact">{tMenu('densityCompact')}</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="comfortable">{tMenu('densityComfortable')}</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="spacious">{tMenu('densitySpacious')}</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </>
          )}

          {/* View-specific extras (auto layout, export, etc.) */}
          {extraMenuItems}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
