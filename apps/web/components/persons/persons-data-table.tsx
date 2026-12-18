'use client';

import { useMemo, useTransition } from 'react';
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type SortingState,
  type VisibilityState,
} from '@tanstack/react-table';
import { useQueryStates } from 'nuqs';
import { useTranslations } from 'next-intl';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { ResponsiveTable, MobileCardListEmpty } from '@/components/ui/responsive-table';
import { personsParsers, type PersonsFilters } from '@/lib/persons/search-params';
import {
  usePersonsColumns,
  getAriaSort,
  COLUMN_ID_TO_SORT_KEY,
  SORT_KEY_TO_COLUMN_ID,
  HIDE_KEY_TO_COLUMN_ID,
} from './persons-columns';
import type { SelectionState } from './use-selection';
import { SelectAllBanner } from './select-all-banner';
import { PersonsMobileList } from './persons-mobile-list';
import type { PersonListItem } from '@ancstra/shared';

interface PersonsDataTableProps {
  data: PersonListItem[];
  total: number;
  selection: SelectionState;
  onToggleRow: (id: string) => void;
  onTogglePage: (pageIds: readonly string[], allChecked: boolean) => void;
  onSelectAllMatching: () => void;
  onClearSelection: () => void;
  /** Phones: rows show checkboxes (selection mode) instead of linking. */
  selecting: boolean;
}

function isRowChecked(selection: SelectionState, id: string): boolean {
  if (selection.kind === 'matching') return !selection.exclude.has(id);
  if (selection.kind === 'ids') return selection.rowIds.has(id);
  return false;
}

export function PersonsDataTable({
  data,
  total,
  selection,
  onToggleRow,
  onTogglePage,
  onSelectAllMatching,
  onClearSelection,
  selecting,
}: PersonsDataTableProps) {
  const [isPending, startTransition] = useTransition();
  const [filters, setFilters] = useQueryStates(personsParsers, {
    shallow: false,
    history: 'push',
    startTransition,
  });

  const sorting: SortingState = useMemo(
    () => [
      {
        id: SORT_KEY_TO_COLUMN_ID[filters.sort] ?? 'updatedAt',
        desc: filters.dir === 'desc',
      },
    ],
    [filters.sort, filters.dir],
  );

  const columnVisibility: VisibilityState = useMemo(() => {
    const v: VisibilityState = {};
    for (const col of filters.hide) {
      const id = HIDE_KEY_TO_COLUMN_ID[col];
      if (id) v[id] = false;
    }
    return v;
  }, [filters.hide]);

  const pageIds = useMemo(() => data.map((p) => p.id), [data]);

  const pageCount = Math.max(1, Math.ceil(total / filters.size));
  const personsColumns = usePersonsColumns();
  const tTable = useTranslations('persons.table');

  const table = useReactTable({
    data,
    columns: personsColumns,
    state: {
      sorting,
      columnVisibility,
      pagination: { pageIndex: filters.page - 1, pageSize: filters.size },
    },
    pageCount,
    manualPagination: true,
    manualSorting: true,
    enableMultiSort: false,
    getRowId: (row) => row.id,
    getCoreRowModel: getCoreRowModel(),
    meta: {
      selection,
      pageIds,
      onToggleRow,
      onTogglePage,
    },
    onSortingChange: (updater) => {
      const next = typeof updater === 'function' ? updater(sorting) : updater;
      const first = next[0];
      if (!first) return;
      const urlKey = COLUMN_ID_TO_SORT_KEY[first.id];
      if (!urlKey) return;
      void setFilters({
        sort: urlKey as PersonsFilters['sort'],
        dir: first.desc ? 'desc' : 'asc',
        page: 1,
      });
    },
    onColumnVisibilityChange: () => {
      // Driven by ColumnsDropdown writing to URL; no-op here.
    },
  });

  const noRows = data.length === 0;

  const desktopTable = (
    <div className="rounded-md border">
      <Table className="[&_td]:py-2.5">
        <TableHeader>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id}>
              {group.headers.map((header) => (
                <TableHead
                  key={header.id}
                  style={{ width: header.getSize() }}
                  aria-sort={getAriaSort(header.column.getIsSorted())}
                >
                  {header.isPlaceholder
                    ? null
                    : flexRender(header.column.columnDef.header, header.getContext())}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {noRows ? (
            <TableRow>
              <TableCell colSpan={personsColumns.length} className="h-24 text-center">
                <div className="flex flex-col items-center gap-2 text-sm text-muted-foreground">
                  <p>{tTable('noPersonsMatch')}</p>
                  <Button
                    variant="link"
                    size="sm"
                    onClick={() => void setFilters(defaultClearFilters())}
                  >
                    {tTable('clearAllFilters')}
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ) : (
            table.getRowModel().rows.map((row) => (
              <TableRow key={row.id}>
                {row.getVisibleCells().map((cell) => (
                  <TableCell key={cell.id}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );

  const mobileList = noRows ? (
    <MobileCardListEmpty>
      <p>{tTable('noPersonsMatch')}</p>
      <Button
        variant="link"
        size="sm"
        onClick={() => void setFilters(defaultClearFilters())}
      >
        {tTable('clearAllFilters')}
      </Button>
    </MobileCardListEmpty>
  ) : (
    <PersonsMobileList
      data={data}
      sort={filters.sort}
      isChecked={(id) => isRowChecked(selection, id)}
      onToggleRow={onToggleRow}
      selecting={selecting}
    />
  );

  return (
    // Phones: room below the last row or pager for the + button.
    <div className="space-y-3 max-md:pb-20">
      <SelectAllBanner
        selection={selection}
        pageIds={pageIds}
        total={total}
        onSelectAllMatching={onSelectAllMatching}
        onClear={onClearSelection}
      />

      <ResponsiveTable
        desktop={desktopTable}
        mobile={mobileList}
        pending={isPending}
      />

      {/* One page needs no pager; the count is in the toolbar. Phones get
          two wide buttons around "2 / 5". */}
      {pageCount > 1 && (
        <div
          className="flex items-center justify-between gap-3 text-sm text-muted-foreground"
          role="status"
          aria-live="polite"
        >
          <span className="hidden md:inline">
            {tTable('pageOf', { page: filters.page, total: pageCount, count: total.toLocaleString() })}
          </span>
          <Button
            variant="outline"
            className="h-11 flex-1 md:hidden"
            disabled={filters.page <= 1}
            onClick={() => void setFilters({ page: filters.page - 1 })}
          >
            {tTable('previous')}
          </Button>
          <span className="tabular-nums md:hidden" aria-label={tTable('pageOf', { page: filters.page, total: pageCount, count: total.toLocaleString() })}>
            {filters.page} / {pageCount}
          </span>
          <Button
            variant="outline"
            className="h-11 flex-1 md:hidden"
            disabled={filters.page >= pageCount}
            onClick={() => void setFilters({ page: filters.page + 1 })}
          >
            {tTable('next')}
          </Button>
          <div className="hidden gap-2 md:flex">
            <Button
              variant="outline"
              size="sm"
              disabled={filters.page <= 1}
              onClick={() => void setFilters({ page: filters.page - 1 })}
            >
              {tTable('previous')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={filters.page >= pageCount}
              onClick={() => void setFilters({ page: filters.page + 1 })}
            >
              {tTable('next')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function defaultClearFilters() {
  return {
    q: '', sex: [], living: [], validation: [],
    bornFrom: null, bornTo: null, diedFrom: null, diedTo: null,
    place: '', placeScope: 'birth' as const,
    citations: 'any' as const, hasProposals: false, complGte: null,
    page: 1,
  };
}
