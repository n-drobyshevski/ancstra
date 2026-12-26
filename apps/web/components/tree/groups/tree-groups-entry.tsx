'use client';

import { useTranslations } from 'next-intl';
import { Layers } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { TreeGroupsPanel } from './tree-groups-panel';
import type { GroupsUi } from './use-groups-ui';
import type { TreeGroup, TreeGroupsApi } from './use-tree-groups';

export interface TreeGroupsEntryProps {
  api: TreeGroupsApi;
  ui: GroupsUi;
  showFrames: boolean;
  onShowFramesChange: (v: boolean) => void;
  onZoomToGroup: (g: TreeGroup) => void;
  visiblePersonIds: ReadonlySet<string>;
}

/** Toolbar button "Groups" (desktop), next to the surname highlight. */
export function TreeGroupsEntry(props: TreeGroupsEntryProps) {
  const t = useTranslations('tree.groups');
  const { ui, api } = props;
  const active = props.showFrames && api.groups.some((g) => g.visible);
  return (
    <Popover open={ui.panelOpen} onOpenChange={ui.setPanelOpen}>
      <PopoverTrigger asChild>
        <Button
          variant={active ? 'default' : 'secondary'}
          size="sm"
          className="h-7 gap-1.5 text-xs"
          aria-label={t('triggerLabel')}
        >
          <Layers className="size-3.5" aria-hidden />
          <span className="@max-5xl/toolbar:hidden">{t('trigger')}</span>
          {api.groups.length > 0 && <span className="tabular-nums opacity-80">{api.groups.length}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[22rem] p-0">
        <TreeGroupsPanel {...props} />
      </PopoverContent>
    </Popover>
  );
}

/** Phones: the same list in a bottom sheet, opened from the bar's menu. */
export function TreeGroupsSheet(props: TreeGroupsEntryProps) {
  const t = useTranslations('tree.groups');
  const { ui } = props;
  return (
    <Sheet open={ui.panelOpen} onOpenChange={ui.setPanelOpen}>
      <SheetContent side="bottom" className="p-0">
        <SheetHeader className="px-4 pt-4 pb-2">
          <SheetTitle>{t('title')}</SheetTitle>
          <SheetDescription>{t('description')}</SheetDescription>
        </SheetHeader>
        <TreeGroupsPanel {...props} />
      </SheetContent>
    </Sheet>
  );
}
