'use client';

import { useCallback, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { BarChart3, Rows2, Rows3, Rows4 } from 'lucide-react';
import { TreeViewToggle } from './tree-view-toggle';
import type { TreeChart } from './tree-view-switch';
import { UnconfirmedToggle, type UnconfirmedToggleProps } from './unconfirmed-toggle';
import { TopologyToggle, type TopologyMode } from './topology-toggle';
import { TreeColumnsDropdown } from './tree-columns-dropdown';
import type { TreeDensity, TreeHidableColumn } from '@/lib/tree/search-params';

interface TreeTableToolbarProps {
  view: 'canvas' | 'table';
  onSetView: (v: 'canvas' | 'table') => void;
  /** Desktop: offer every view instead of Canvas / Table. */
  onSetChart?: (c: TreeChart) => void;
  showGaps: boolean;
  onToggleGaps: () => void;
  topologyMode: TopologyMode;
  onTopologyModeChange: (mode: TopologyMode) => void;
  topologyReferenceName: string | null;
  /** Density (table view only). */
  density?: TreeDensity;
  onDensityChange?: (next: TreeDensity) => void;
  /** Column visibility (table view only). */
  hiddenColumns?: readonly TreeHidableColumn[];
  onHiddenColumnsChange?: (next: TreeHidableColumn[]) => void;
  /** Who else has the tree open. */
  people?: ReactNode;
  unconfirmed: UnconfirmedToggleProps;
}

const DENSITY_OPTIONS: { value: TreeDensity; icon: typeof Rows2 }[] = [
  { value: 'compact', icon: Rows4 },
  { value: 'comfortable', icon: Rows3 },
  { value: 'spacious', icon: Rows2 },
];

export function TreeTableToolbar({
  view,
  onSetView,
  onSetChart,
  showGaps,
  onToggleGaps,
  topologyMode,
  onTopologyModeChange,
  topologyReferenceName,
  density = 'comfortable',
  onDensityChange,
  hiddenColumns,
  onHiddenColumnsChange,
  people,
  unconfirmed,
}: TreeTableToolbarProps) {
  const t = useTranslations('tree.tableToolbar');
  const tDensity = useTranslations('tree.tableToolbar.density');
  const isTableView = view === 'table';

  const handleDensity = useCallback(
    (next: TreeDensity) => {
      onDensityChange?.(next);
    },
    [onDensityChange],
  );

  return (
    <div className="border-b border-border bg-background">
      <div className="flex items-center justify-between gap-2 px-4 py-2">
        <div className="flex items-center gap-1.5">
          <TreeViewToggle view={view} onSetView={onSetView} onSetChart={onSetChart} />
        </div>

        <div className="flex items-center gap-1.5 flex-wrap justify-end">
          {people}
          <TopologyToggle
            mode={topologyMode}
            onModeChange={onTopologyModeChange}
            referenceName={topologyReferenceName}
          />

          <Separator orientation="vertical" className="h-5 mx-0.5" />

          <UnconfirmedToggle {...unconfirmed} />
          <Button
            variant={showGaps ? 'default' : 'secondary'}
            size="sm"
            className="h-7 text-xs gap-1"
            onClick={onToggleGaps}
          >
            <BarChart3 className="size-3.5" />
            {t('dataQuality')}
          </Button>

          {isTableView && onDensityChange && (
            <>
              <Separator orientation="vertical" className="h-5 mx-0.5" />
              <div
                className="flex items-center rounded-md border bg-background overflow-hidden"
                role="radiogroup"
                aria-label={t('rowDensityAriaLabel')}
              >
                {DENSITY_OPTIONS.map((opt, i) => {
                  const Icon = opt.icon;
                  const active = density === opt.value;
                  const optLabel = tDensity(opt.value);
                  return (
                    <Button
                      key={opt.value}
                      variant={active ? 'secondary' : 'ghost'}
                      size="sm"
                      role="radio"
                      aria-checked={active}
                      aria-label={t('densityAriaLabel', { label: optLabel })}
                      className={
                        'h-7 w-7 p-0 rounded-none ' +
                        (i === 0 ? 'rounded-l-md ' : '') +
                        (i === DENSITY_OPTIONS.length - 1 ? 'rounded-r-md ' : '')
                      }
                      onClick={() => handleDensity(opt.value)}
                    >
                      <Icon className="size-3.5" aria-hidden />
                    </Button>
                  );
                })}
              </div>
            </>
          )}

          {isTableView && hiddenColumns && onHiddenColumnsChange && (
            <TreeColumnsDropdown
              hidden={hiddenColumns}
              onChange={onHiddenColumnsChange}
            />
          )}
        </div>
      </div>
    </div>
  );
}
