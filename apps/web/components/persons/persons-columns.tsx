'use client';

import { IntentPrefetchLink } from '@/components/ui/intent-prefetch-link';
import { useMemo } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { formatDistanceToNow, parseISO } from 'date-fns';
import { useLocale, useTranslations } from 'next-intl';
import type { ColumnDef, SortDirection } from '@tanstack/react-table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PersonPortrait } from '@/components/photos/person-portrait';
import { CompletenessCell } from './completeness-cell';
import type { PersonListItem } from '@ancstra/shared';
import { formatGenealogicalDate } from '@ancstra/shared/date-display';
import type { HidableColumn } from '@/lib/persons/search-params';
import { Checkbox } from '@/components/ui/checkbox';
import type { SelectionState } from './use-selection';

declare module '@tanstack/react-table' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars, @typescript-eslint/no-unnecessary-type-constraint
  interface TableMeta<TData extends unknown> {
    selection?: SelectionState;
    pageIds?: readonly string[];
    onToggleRow?: (id: string) => void;
    onTogglePage?: (pageIds: readonly string[], allChecked: boolean) => void;
  }
}

const SEX_EDGE: Record<string, string> = {
  M: 'bg-[var(--sex-male)]',
  F: 'bg-[var(--sex-female)]',
  U: 'bg-[var(--sex-unknown)]',
};

/** Given name, then surname in small caps: the same as on the tree cards. */
export function PersonName({ givenName, surname }: { givenName: string; surname: string }) {
  return (
    <>
      {givenName}
      {givenName && surname ? ' ' : ''}
      <span className="font-medium tracking-wide [font-variant-caps:all-small-caps]">{surname}</span>
    </>
  );
}

function formatRelative(iso: string | undefined): string {
  if (!iso) return '—';
  try {
    return formatDistanceToNow(parseISO(iso), { addSuffix: true });
  } catch {
    return '—';
  }
}

function SortIndicator({ direction }: { direction: false | SortDirection }) {
  if (direction === 'asc') return <ArrowUp className="ml-1 h-3 w-3" aria-hidden />;
  if (direction === 'desc') return <ArrowDown className="ml-1 h-3 w-3" aria-hidden />;
  return null;
}

interface SortableHeaderProps {
  label: string;
  isSorted: false | SortDirection;
  onClick: () => void;
}

function SortableHeader({ label, isSorted, onClick }: SortableHeaderProps) {
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={onClick}
      className="-ml-3 h-8 data-[state=sorted]:font-medium"
      data-state={isSorted ? 'sorted' : undefined}
    >
      {label}
      <SortIndicator direction={isSorted} />
    </Button>
  );
}

export function getAriaSort(direction: false | SortDirection): 'ascending' | 'descending' | 'none' {
  if (direction === 'asc') return 'ascending';
  if (direction === 'desc') return 'descending';
  return 'none';
}

/**
 * Builds the persons table column definitions with translated headers and
 * cell labels. Hook form so it can read translations from the React tree.
 */
export function usePersonsColumns(): ColumnDef<PersonListItem>[] {
  const locale = useLocale();
  const tHeaders = useTranslations('persons.table.headers');
  const tSex = useTranslations('persons.table.sex');
  const tValidation = useTranslations('persons.table.validation');
  const tTable = useTranslations('persons.table');

  return useMemo<ColumnDef<PersonListItem>[]>(
    () => [
      {
        id: 'select',
        enableSorting: false,
        enableHiding: false,
        size: 32,
        header: ({ table }) => {
          const meta = table.options.meta;
          const selection = meta?.selection;
          const pageIds = meta?.pageIds ?? [];
          if (!selection || !meta?.onTogglePage) return null;

          let checked: boolean | 'indeterminate' = false;
          if (selection.kind === 'matching') {
            const someExcluded = pageIds.some((id) => selection.exclude.has(id));
            const allExcluded = pageIds.length > 0 && pageIds.every((id) => selection.exclude.has(id));
            checked = allExcluded ? false : someExcluded ? 'indeterminate' : true;
          } else if (selection.kind === 'ids') {
            const checkedCount = pageIds.filter((id) => selection.rowIds.has(id)).length;
            checked = checkedCount === 0 ? false : checkedCount === pageIds.length ? true : 'indeterminate';
          }

          return (
            <Checkbox
              checked={checked}
              onCheckedChange={() => {
                const allChecked = checked === true;
                meta.onTogglePage!(pageIds, allChecked);
              }}
              aria-label={checked === true ? tTable('deselectAllOnPage') : tTable('selectAllOnPage')}
            />
          );
        },
        cell: ({ row, table }) => {
          const meta = table.options.meta;
          const selection = meta?.selection;
          if (!selection || !meta?.onToggleRow) return null;

          const id = row.original.id;
          const isChecked =
            selection.kind === 'matching'
              ? !selection.exclude.has(id)
              : selection.kind === 'ids'
                ? selection.rowIds.has(id)
                : false;
          const fullName = `${row.original.givenName} ${row.original.surname}`.trim();

          return (
            <Checkbox
              checked={isChecked}
              onCheckedChange={() => meta.onToggleRow!(id)}
              aria-label={isChecked ? tTable('deselectPerson', { name: fullName }) : tTable('selectPerson', { name: fullName })}
            />
          );
        },
      },
      {
        id: 'name',
        accessorFn: (row) => `${row.surname} ${row.givenName}`,
        header: ({ column }) => (
          <SortableHeader
            label={tHeaders('name')}
            isSorted={column.getIsSorted()}
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          />
        ),
        cell: ({ row }) => (
          <span className="flex min-w-0 items-center gap-2.5">
            {/* Sex as the same coloured edge the tree cards use, not a pill. */}
            <span
              aria-label={tSex(row.original.sex)}
              role="img"
              className={`h-5 w-1 shrink-0 rounded-full ${SEX_EDGE[row.original.sex] ?? SEX_EDGE.U}`}
            />
            <IntentPrefetchLink
              href={`/persons/${row.original.id}`}
              className="truncate underline-offset-4 hover:underline"
              style={{ viewTransitionName: `person-${row.original.id}` }}
            >
              <PersonName givenName={row.original.givenName} surname={row.original.surname} />
            </IntentPrefetchLink>
            {row.original.validation === 'proposed' && (
              <Badge
                variant="outline"
                className="shrink-0 border-status-warning-text bg-status-warning-bg text-[11px] text-status-warning-text"
              >
                {tValidation('proposed')}
              </Badge>
            )}
            {/* On the right, so names keep one left edge whether or not there is a photo. */}
            <PersonPortrait personId={row.original.id} className="-my-1.5 ml-auto size-8" />
          </span>
        ),
        enableHiding: false,
        enableSorting: true,
      },
      {
        id: 'born',
        accessorKey: 'birthDate',
        header: ({ column }) => (
          <SortableHeader
            label={tHeaders('birth')}
            isSorted={column.getIsSorted()}
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          />
        ),
        cell: ({ row }) => {
          const { birthDate, birthPlace } = row.original;
          if (!birthDate && !birthPlace) return <span className="text-muted-foreground/60">{tTable('emDash')}</span>;
          return (
            <span className="block max-w-[18rem] truncate text-muted-foreground">
              {birthDate && <span className="tabular-nums text-foreground/80">{formatGenealogicalDate(birthDate, locale)}</span>}
              {birthDate && birthPlace && <span aria-hidden> · </span>}
              {birthPlace}
            </span>
          );
        },
        enableSorting: true,
        size: 240,
      },
      {
        id: 'died',
        accessorKey: 'deathDate',
        header: ({ column }) => (
          <SortableHeader
            label={tHeaders('death')}
            isSorted={column.getIsSorted()}
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          />
        ),
        cell: ({ row }) => (
          <span className={row.original.deathDate ? 'tabular-nums text-foreground/80' : 'text-muted-foreground/60'}>
            {row.original.deathDate ? formatGenealogicalDate(row.original.deathDate, locale) : tTable('emDash')}
          </span>
        ),
        enableSorting: true,
        size: 96,
      },
      {
        id: 'completeness',
        accessorKey: 'completeness',
        header: ({ column }) => (
          <SortableHeader
            label={tHeaders('completeness')}
            isSorted={column.getIsSorted()}
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          />
        ),
        cell: ({ row }) => <CompletenessCell person={row.original} />,
        enableSorting: true,
        size: 128,
      },
      {
        id: 'sourcesCount',
        accessorKey: 'sourcesCount',
        header: ({ column }) => (
          <div className="text-right">
            <SortableHeader
              label={tHeaders('sources')}
              isSorted={column.getIsSorted()}
              onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
            />
          </div>
        ),
        cell: ({ row }) => (
          <div className={`text-right tabular-nums ${row.original.sourcesCount ? '' : 'text-muted-foreground/60'}`}>
            {row.original.sourcesCount ?? 0}
          </div>
        ),
        enableSorting: true,
        size: 80,
      },
      {
        id: 'updatedAt',
        accessorKey: 'updatedAt',
        header: ({ column }) => (
          <SortableHeader
            label={tHeaders('lastEdited')}
            isSorted={column.getIsSorted()}
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          />
        ),
        cell: ({ row }) => (
          <span className="text-muted-foreground text-xs">
            {formatRelative(row.original.updatedAt)}
          </span>
        ),
        enableSorting: true,
        size: 128,
      },
    ],
    [tHeaders, tSex, tValidation, tTable, locale],
  );
}

export const SORT_KEY_TO_COLUMN_ID: Record<string, string> = {
  name: 'name', born: 'born', died: 'died',
  compl: 'completeness', sources: 'sourcesCount', edited: 'updatedAt',
};
export const COLUMN_ID_TO_SORT_KEY: Record<string, string> = {
  name: 'name', born: 'born', died: 'died',
  completeness: 'compl', sourcesCount: 'sources', updatedAt: 'edited',
};

// Sex and validation are shown in the name cell now, so they're no longer
// separate columns to toggle (the keys stay valid in old URLs).
export const HIDABLE_COLUMN_IDS: readonly HidableColumn[] = [
  'birthDate', 'deathDate', 'completeness', 'sourcesCount', 'updatedAt',
];

export const COLUMN_ID_TO_HIDE_KEY: Record<string, HidableColumn> = {
  sex: 'sex', born: 'birthDate', died: 'deathDate',
  completeness: 'completeness', sourcesCount: 'sourcesCount',
  validation: 'validation', updatedAt: 'updatedAt',
};
export const HIDE_KEY_TO_COLUMN_ID: Record<HidableColumn, string> = {
  sex: 'sex', birthDate: 'born', deathDate: 'died',
  completeness: 'completeness', sourcesCount: 'sourcesCount',
  validation: 'validation', updatedAt: 'updatedAt',
};
