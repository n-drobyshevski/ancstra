'use client';

import { Filter } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from '@/components/ui/drawer';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { TreeSidebar } from './tree-sidebar';
import { useTreeTableFilters } from './use-tree-table-filters';
import { countActiveTreeFilters } from '@/lib/tree/active-filter-count';
import type { TreeYearBounds } from '@/lib/persons/year-bounds';

// Mobile counterpart to the desktop sidebar — same TreeSidebar contents
// rendered inside a Drawer triggered by a Filters button. Used by the
// mobile view bar in table mode.
export function TreeMobileFiltersDrawer({ yearBounds }: { yearBounds: TreeYearBounds }) {
  const t = useTranslations('tree.mobile.filtersDrawer');
  const { filters } = useTreeTableFilters();
  const activeCount = countActiveTreeFilters(filters);

  return (
    <Drawer>
      <DrawerTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative size-10"
          aria-label={
            activeCount > 0
              ? t('openLabelWithCount', { count: activeCount })
              : t('openLabel')
          }
        >
          {/* Icon only: the phone bar also holds the search field and the
              view switch, and the aria-label names it. */}
          <Filter className="size-4" aria-hidden />
          {activeCount > 0 && (
            <Badge className="absolute right-0.5 top-0.5 h-4 min-w-4 px-1 text-[10px]" aria-hidden>
              {activeCount}
            </Badge>
          )}
        </Button>
      </DrawerTrigger>
      <DrawerContent>
        <DrawerHeader className="text-left">
          <DrawerTitle>{t('drawerTitle')}</DrawerTitle>
        </DrawerHeader>
        <ScrollArea className="max-h-[70vh] pb-8">
          <TreeSidebar yearBounds={yearBounds} />
        </ScrollArea>
      </DrawerContent>
    </Drawer>
  );
}
