'use client';

import { useMemo } from 'react';
import { debounce } from 'nuqs';
import { SlidersHorizontal, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  Drawer, DrawerContent, DrawerHeader, DrawerTitle, DrawerTrigger,
} from '@/components/ui/drawer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { SortSheet, type SortOption, type SortValue } from '@/components/ui/sort-sheet';
import { useDerivedState } from '@/hooks/use-derived-state';
import { PersonsSidebar } from './persons-sidebar';
import { ColumnsDropdown } from './columns-dropdown';
import { usePersonsFilters } from './use-persons-filters';
import { countActiveFilters } from '@/lib/persons/active-filter-count';
import type { PersonsFilters } from '@/lib/persons/search-params';
import type { TreeYearBounds } from '@/lib/persons/year-bounds';

type PersonsSortKey = NonNullable<PersonsFilters['sort']>;

interface PersonsToolbarProps {
  yearBounds: TreeYearBounds;
  total: number;
  /** Phones only: rows show checkboxes instead of opening the person. */
  selecting: boolean;
  onSelectingChange: (next: boolean) => void;
}

/**
 * One row above the list. Search comes first because finding a name is what
 * this page is mostly for; the facets stay in the sidebar (desktop) or a
 * drawer (phones). On phones the row is search + filters + sort, with
 * "Select" for bulk actions, so cards don't carry a checkbox each.
 */
export function PersonsToolbar({ yearBounds, total, selecting, onSelectingChange }: PersonsToolbarProps) {
  const t = useTranslations('persons.toolbar');
  const tList = useTranslations('persons.list');
  const tSearch = useTranslations('persons.facets.search');
  const tTable = useTranslations('persons.table');
  const tHeaders = useTranslations('persons.table.headers');
  const { filters, setFilters } = usePersonsFilters();
  const [query, setQuery] = useDerivedState(filters.q);
  const activeCount = countActiveFilters(filters) - (filters.q.trim() ? 1 : 0);

  const sortOptions = useMemo<readonly SortOption<PersonsSortKey>[]>(
    () => [
      { value: 'edited', label: tHeaders('lastEdited'), defaultDir: 'desc' },
      { value: 'name', label: tHeaders('name') },
      { value: 'born', label: tHeaders('birth') },
      { value: 'died', label: tHeaders('death') },
      { value: 'compl', label: tHeaders('completeness'), defaultDir: 'desc' },
      { value: 'sources', label: tHeaders('sources'), defaultDir: 'desc' },
    ],
    [tHeaders],
  );
  const sortValue: SortValue<PersonsSortKey> = { key: filters.sort, dir: filters.dir };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1 md:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            placeholder={tSearch('placeholder')}
            aria-label={tSearch('ariaLabel')}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              void setFilters({ q: e.target.value, page: 1 }, { limitUrlUpdates: debounce(300) });
            }}
            className="h-11 pl-9 md:h-9"
          />
        </div>

        {/* Phones: filters and sort as icon buttons next to the search. */}
        <Drawer>
          <DrawerTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              className="relative size-11 shrink-0 md:hidden"
              aria-label={activeCount > 0 ? t('openFiltersWithCount', { count: activeCount }) : t('openFilters')}
            >
              <SlidersHorizontal className="size-4" aria-hidden />
              {activeCount > 0 && (
                <span aria-hidden className="absolute -right-1 -top-1 flex size-5 items-center justify-center rounded-full bg-primary text-[11px] font-medium text-primary-foreground">
                  {activeCount}
                </span>
              )}
            </Button>
          </DrawerTrigger>
          <DrawerContent>
            <DrawerHeader className="text-left">
              <DrawerTitle>{t('drawerTitle')}</DrawerTitle>
            </DrawerHeader>
            <ScrollArea className="max-h-[70vh] pb-8">
              <PersonsSidebar yearBounds={yearBounds} />
            </ScrollArea>
          </DrawerContent>
        </Drawer>
        <SortSheet<PersonsSortKey>
          options={sortOptions}
          value={sortValue}
          onValueChange={(next) => void setFilters({ sort: next.key, dir: next.dir, page: 1 })}
          triggerLabel={tTable('sort')}
          title={tTable('sortBy')}
          // Icon-only on the phone row; the sheet itself names the options.
          className="size-11 shrink-0 px-0 md:hidden [&>span]:sr-only [&>svg:not(:first-child)]:hidden"
        />

        {/* Desktop: the count and the column picker on the right. */}
        <span className="ml-auto hidden text-sm tabular-nums text-muted-foreground md:inline" role="status" aria-live="polite">
          {tList('count', { count: total })}
        </span>
        <div className="hidden md:block">
          <ColumnsDropdown hidden={filters.hide} onChange={(next) => void setFilters({ hide: next })} />
        </div>
      </div>

      {/* Phones: count on the left, Select on the right. */}
      <div className="flex items-center justify-between md:hidden">
        <span className="text-sm tabular-nums text-muted-foreground" role="status" aria-live="polite">
          {tList('count', { count: total })}
        </span>
        {total > 0 && (
          <Button variant="ghost" size="sm" className="-mr-2 h-9" onClick={() => onSelectingChange(!selecting)}>
            {selecting ? tList('done') : tList('select')}
          </Button>
        )}
      </div>
    </div>
  );
}
