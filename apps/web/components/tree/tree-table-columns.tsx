'use client';

import { isKnownLiving } from '@ancstra/shared/living';
import { useMemo } from 'react';
import { ArrowDown, ArrowUp, Network, ShieldAlert, ShieldCheck, Sprout } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ColumnDef, SortDirection } from '@tanstack/react-table';
import type { PersonListItem } from '@ancstra/shared';
import { Button } from '@/components/ui/button';
import { CompletenessCell } from '@/components/persons/completeness-cell';
import { PortraitOverInitials } from '@/components/photos/person-portrait';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { yearLabel } from '@/lib/tree/lifespan';
import { sexTokens, getInitials } from './detail-sections';
import { UnconfirmedBadge } from './unconfirmed-badge';

/** Row shape passed to TanStack — PersonListItem + precomputed childCount. */
export interface TreePersonRow extends PersonListItem {
  childCount: number;
}

declare module '@tanstack/react-table' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars, @typescript-eslint/no-unnecessary-type-constraint
  interface TableMeta<TData extends unknown> {
    onSelectPerson?: (personId: string) => void;
    onSelectRelative?: (personId: string) => void;
    onSetTopologyAnchor?: (person: PersonListItem) => void;
    onSeeOnTree?: (personId: string) => void;
    selectedPersonId?: string | null;
    isAnchorMode?: boolean;
    relationships?: {
      parents: Record<string, { id: string; name: string }[]>;
      spouses: Record<string, { id: string; name: string }[]>;
    };
  }
}

/**
 * Compact lifespan string. Caller supplies translated labels so this stays
 * pure and locale-aware. Returns "1842 – 1917" / "1842 – Living" / "b. 1842"
 * / "d. 1917" / em-dash fallback.
 */
export function compactLifespan(
  birthDate: string | null | undefined,
  deathDate: string | null | undefined,
  isLiving: boolean | undefined,
  s: { living: string; birthPrefix: (year: string) => string; deathPrefix: (year: string) => string; emDash: string },
): string {
  // yearLabel keeps the qualifier: "<1561", ">1900", "~1880".
  const by = yearLabel(birthDate);
  const dy = yearLabel(deathDate);
  if (by && dy) return `${by} – ${dy}`;
  if (by && isLiving) return `${by} – ${s.living}`;
  if (by) return s.birthPrefix(by);
  if (dy) return s.deathPrefix(dy);
  return s.emDash;
}

/** Year accessor for sorting; undefined sorts last. */
function birthYearAccessor(p: TreePersonRow): number | undefined {
  const m = p.birthDate?.match(/\b(\d{4})\b/);
  return m ? parseInt(m[1], 10) : undefined;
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

export function SortableHeader({ label, isSorted, onClick }: SortableHeaderProps) {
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
 * Builds the tree-table column definitions with translated headers, status
 * badges, and lifespan strings. Hook form so it can read translations from
 * the React tree.
 */
export function useTreeTableColumns(): ColumnDef<TreePersonRow>[] {
  const tHeaders = useTranslations('tree.table.headers');
  const tSex = useTranslations('tree.table.sex');
  const tStatus = useTranslations('tree.table.status');
  const tLifespan = useTranslations('tree.table.lifespan');
  const tTable = useTranslations('tree.table');

  return useMemo<ColumnDef<TreePersonRow>[]>(() => {
    const lifespanStrings = {
      living: tLifespan('living'),
      birthPrefix: (year: string) => tLifespan('birthPrefix', { year }),
      deathPrefix: (year: string) => tLifespan('deathPrefix', { year }),
      emDash: tLifespan('emDash'),
    };

    return [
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
        cell: ({ row }) => {
          const p = row.original;
          const tokens = sexTokens[p.sex];
          return (
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className="relative size-7 shrink-0 rounded-full flex items-center justify-center text-[10px] font-semibold"
                style={{ backgroundColor: tokens.bg, color: tokens.text }}
                aria-hidden
              >
                {getInitials(p.givenName, p.surname)}
                <PortraitOverInitials personId={p.id} />
              </div>
              <span className="font-medium truncate">
                {p.givenName} {p.surname}
              </span>
              {p.unconfirmed && <UnconfirmedBadge />}
            </div>
          );
        },
        enableSorting: true,
        size: 240,
      },
      {
        id: 'lifespan',
        accessorFn: birthYearAccessor,
        header: ({ column }) => (
          <SortableHeader
            label={tHeaders('lifespan')}
            isSorted={column.getIsSorted()}
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          />
        ),
        cell: ({ row }) => {
          const p = row.original;
          return (
            <span className="text-muted-foreground tabular-nums text-xs">
              {compactLifespan(p.birthDate, p.deathDate, isKnownLiving(p), lifespanStrings)}
            </span>
          );
        },
        sortUndefined: 'last',
        enableSorting: true,
        size: 140,
      },
      {
        id: 'sex',
        accessorKey: 'sex',
        header: ({ column }) => (
          <SortableHeader
            label={tHeaders('sex')}
            isSorted={column.getIsSorted()}
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          />
        ),
        cell: ({ row }) => {
          const p = row.original;
          const colorVar =
            p.sex === 'M' ? 'var(--sex-male)' : p.sex === 'F' ? 'var(--sex-female)' : 'var(--sex-unknown)';
          const label = tSex(p.sex);
          return (
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  className="inline-block size-2 rounded-full"
                  style={{ backgroundColor: colorVar }}
                  aria-label={label}
                />
              </TooltipTrigger>
              <TooltipContent>{label}</TooltipContent>
            </Tooltip>
          );
        },
        enableSorting: true,
        size: 56,
      },
      {
        id: 'status',
        enableSorting: false,
        size: 64,
        header: () => (
          <span className="sr-only">{tHeaders('status')}</span>
        ),
        cell: ({ row }) => {
          const p = row.original;
          return (
            <div className="flex items-center gap-1">
              {p.validation === 'proposed' ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <ShieldAlert
                      className="size-3.5"
                      style={{ color: 'var(--status-proposed)' }}
                      aria-label={tStatus('proposedAria')}
                    />
                  </TooltipTrigger>
                  <TooltipContent>{tStatus('proposedTooltip')}</TooltipContent>
                </Tooltip>
              ) : (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <ShieldCheck
                      className="size-3.5"
                      style={{ color: 'var(--status-confirmed)' }}
                      aria-label={tStatus('confirmedAria')}
                    />
                  </TooltipTrigger>
                  <TooltipContent>{tStatus('confirmedTooltip')}</TooltipContent>
                </Tooltip>
              )}
              {isKnownLiving(p) && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Sprout
                      className="size-3.5"
                      style={{ color: 'var(--status-confirmed)' }}
                      aria-label={tStatus('livingAria')}
                    />
                  </TooltipTrigger>
                  <TooltipContent>{tStatus('livingTooltip')}</TooltipContent>
                </Tooltip>
              )}
            </div>
          );
        },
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
        id: 'parents',
        enableSorting: false,
        size: 160,
        header: () => tHeaders('parents'),
        cell: ({ row, table }) => {
          const list = table.options.meta?.relationships?.parents[row.original.id] ?? [];
          const onPick = table.options.meta?.onSelectRelative;
          if (list.length === 0) return <span className="text-muted-foreground">{tTable('noRelatives')}</span>;
          return (
            <span className="truncate inline-block max-w-[160px]">
              {list.map((p, i) => (
                <span key={p.id}>
                  {i > 0 && <span className="text-muted-foreground">, </span>}
                  <button
                    type="button"
                    className="text-primary underline-offset-2 hover:underline"
                    onClick={(e) => {
                      e.stopPropagation();
                      onPick?.(p.id);
                    }}
                  >
                    {p.name}
                  </button>
                </span>
              ))}
            </span>
          );
        },
      },
      {
        id: 'spouses',
        enableSorting: false,
        size: 160,
        header: () => tHeaders('spouses'),
        cell: ({ row, table }) => {
          const list = table.options.meta?.relationships?.spouses[row.original.id] ?? [];
          const onPick = table.options.meta?.onSelectRelative;
          if (list.length === 0) return <span className="text-muted-foreground">{tTable('noRelatives')}</span>;
          return (
            <span className="truncate inline-block max-w-[160px]">
              {list.map((s, i) => (
                <span key={s.id}>
                  {i > 0 && <span className="text-muted-foreground">, </span>}
                  <button
                    type="button"
                    className="text-primary underline-offset-2 hover:underline"
                    onClick={(e) => {
                      e.stopPropagation();
                      onPick?.(s.id);
                    }}
                  >
                    {s.name}
                  </button>
                </span>
              ))}
            </span>
          );
        },
      },
      {
        id: 'children',
        accessorKey: 'childCount',
        header: ({ column }) => (
          <div className="text-right">
            <SortableHeader
              label={tHeaders('children')}
              isSorted={column.getIsSorted()}
              onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
            />
          </div>
        ),
        cell: ({ row }) => (
          <div className="text-right tabular-nums">{row.original.childCount}</div>
        ),
        enableSorting: true,
        size: 80,
      },
      {
        id: 'seeOnTree',
        enableSorting: false,
        size: 48,
        header: () => <span className="sr-only">{tHeaders('focus')}</span>,
        cell: ({ row, table }) => {
          const p = row.original;
          const onSeeOnTree = table.options.meta?.onSeeOnTree;
          if (!onSeeOnTree) return null;
          return (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={tTable('mobile.focusAriaLabel', { name: `${p.givenName} ${p.surname}` })}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSeeOnTree(p.id);
                  }}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary md:opacity-0 md:group-hover/row:opacity-100"
                >
                  <Network className="size-4" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent>{tHeaders('focus')}</TooltipContent>
            </Tooltip>
          );
        },
      },
    ];
  }, [tHeaders, tSex, tStatus, tLifespan, tTable]);
}

export const TREE_SORT_KEY_TO_COLUMN_ID: Record<string, string> = {
  name: 'name',
  lifespan: 'lifespan',
  sex: 'sex',
  children: 'children',
};

export const TREE_COLUMN_ID_TO_SORT_KEY: Record<string, 'name' | 'lifespan' | 'sex' | 'children'> = {
  name: 'name',
  lifespan: 'lifespan',
  sex: 'sex',
  children: 'children',
};
