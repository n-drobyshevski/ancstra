'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { PersonListItem, TreeData } from '@ancstra/shared';
import { Button } from '@/components/ui/button';
import { Menubar } from '@/components/ui/menubar';
import { Separator } from '@/components/ui/separator';
import { Slider } from '@/components/ui/slider';
import { RoleGate } from '@/components/auth/role-gate';
import type { TreeViewMenuProps } from './tree-view-menu';
import { TreeViewToggle } from './tree-view-toggle';
import { TreeViewMenu } from './tree-view-menu';
import { TreeExportMenu } from './tree-export-menu';
import { TreeSurnameHighlightPopover } from './tree-surname-highlight-popover';
import { TreeFiltersTrigger } from './tree-filters-trigger';
import { TreeJumpSearch } from './tree-jump-search';
import { PeopleOnline } from './people-online';
import { UnconfirmedToggle, type UnconfirmedToggleProps } from './unconfirmed-toggle';
import type { TreeChart } from './tree-view-switch';
import type { SurnameHighlightStyle } from '@/lib/tree/view-prefs-storage';
import type { TreeExportApi } from '@/lib/tree/use-tree-export';

interface TreeToolbarProps extends TreeViewMenuProps {
  // Palette
  onTogglePalette: () => void;
  paletteOpen: boolean;

  // View toggle
  view: 'canvas' | 'table';
  onSetView: (v: 'canvas' | 'table') => void;
  /** Offer every view instead of Canvas / Table. */
  onSetChart?: (c: TreeChart) => void;
  chart?: TreeChart;
  /** How the current view is shown. Takes the place of "New person". */
  modeSwitch?: ReactNode;

  // Jump-to-person
  persons: readonly PersonListItem[];
  jumpOpen: boolean;
  onJumpOpenChange: (open: boolean) => void;
  onJump: (personId: string) => void;
  homePersonId: string | null;
  recentIds: readonly string[];

  // Filter panel — controlled by the canvas (which mounts the panel inside
  // its viewport). The trigger here just toggles the canvas's state.
  filtersOpen: boolean;
  onFiltersOpenChange: (open: boolean) => void;

  // Surname-branch highlight (right cluster, before filter pills)
  treeData: TreeData;
  activeHighlightSurname: string | null;
  onHighlightSurnameChange: (surname: string | null) => void;
  surnameHighlightStyle: SurnameHighlightStyle;
  onSurnameHighlightStyleChange: (s: SurnameHighlightStyle) => void;

  /** Tree-groups button, placed next to the surname highlight. */
  groupsEntry?: ReactNode;

  /** Shows or hides unconfirmed people without a link to the family. */
  unconfirmed?: UnconfirmedToggleProps;

  /** The canvas's export: it owns the state, because it must render every card. */
  treeExport: TreeExportApi;

  // Active-thread time-scrubber. Visible only when a research thread is
  // active (canvas passes `threadScrubberVisible=true`). Value is in [0..1]
  // where 1 = "now" and 0 = the earliest event in the thread.
  threadScrubberVisible?: boolean;
  threadScrubberValue?: number;
  onThreadScrubberChange?: (v: number) => void;
}

export function TreeToolbar(props: TreeToolbarProps) {
  // Partition: pull toolbar-only props out so they are NOT forwarded into
  // <TreeViewMenu />. The rest is structurally `TreeViewMenuProps` because
  // `TreeToolbarProps extends TreeViewMenuProps` plus the toolbar-only fields
  // below — removing them leaves exactly the menu's prop surface.
  const {
    onTogglePalette,
    paletteOpen,
    view,
    onSetView,
    onSetChart,
    chart,
    modeSwitch,
    persons,
    jumpOpen,
    onJumpOpenChange,
    onJump,
    homePersonId,
    recentIds,
    filtersOpen,
    onFiltersOpenChange,
    treeData,
    activeHighlightSurname,
    onHighlightSurnameChange,
    surnameHighlightStyle,
    onSurnameHighlightStyleChange,
    groupsEntry,
    unconfirmed,
    treeExport,
    threadScrubberVisible,
    threadScrubberValue,
    onThreadScrubberChange,
    ...viewMenuProps
  } = props;
  const t = useTranslations('tree.toolbar');

  return (
    // With the details panel open there may be no room for every label: buttons
    // shorten to icons first, and only then does the row break in two.
    <div className="@container/toolbar flex flex-wrap items-center justify-between gap-y-1.5 border-b border-border bg-background px-4 py-2">
      <div className="flex items-center gap-1.5">
        <TreeViewToggle view={view} onSetView={onSetView} chart={chart} onSetChart={onSetChart} />

        <Separator orientation="vertical" className="h-5 mx-0.5" />

        {modeSwitch || (
          <RoleGate permission="person:create">
            <Button
              size="sm"
              variant={paletteOpen ? 'default' : 'secondary'}
              onClick={onTogglePalette}
            >
              {t('newPerson')}
            </Button>
          </RoleGate>
        )}

        <Separator orientation="vertical" className="h-5 mx-0.5" />

        <Menubar className="border-0 bg-transparent p-0 h-7">
          <TreeViewMenu {...viewMenuProps} />
          <TreeExportMenu treeExport={treeExport} />
        </Menubar>
      </div>

      <div className="flex items-center gap-1.5">
        {threadScrubberVisible && (
          <>
            <span className="text-xs text-muted-foreground select-none">{t('time')}</span>
            <Slider
              value={[threadScrubberValue ?? 1]}
              min={0}
              max={1}
              step={0.01}
              onValueChange={(v) => onThreadScrubberChange?.(v[0] ?? 1)}
              className="w-32"
              aria-label={t('timeScrubber')}
            />
            <Separator orientation="vertical" className="h-5 mx-0.5" />
          </>
        )}

        <PeopleOnline persons={treeData.persons} onJump={onJump} followOn={viewMenuProps.activeLayoutId} />

        <TreeJumpSearch
          persons={persons}
          open={jumpOpen}
          onOpenChange={onJumpOpenChange}
          onJump={onJump}
          homePersonId={homePersonId}
          recentIds={recentIds}
        />

        <TreeSurnameHighlightPopover
          treeData={treeData}
          activeSurname={activeHighlightSurname}
          onChangeSurname={onHighlightSurnameChange}
          highlightStyle={surnameHighlightStyle}
          onChangeHighlightStyle={onSurnameHighlightStyleChange}
        />

        {groupsEntry}
        {unconfirmed && <UnconfirmedToggle {...unconfirmed} />}

        {/* Sex and living filters live in the filters panel (with chips for
            active ones), so the toolbar keeps one entry point. */}
        <TreeFiltersTrigger
          open={filtersOpen}
          onOpenChange={onFiltersOpenChange}
        />
      </div>
    </div>
  );
}
