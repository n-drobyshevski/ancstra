'use client';

import { useRef } from 'react';
import { ArrowLeft, Pentagon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { PersonPicker } from '@/components/research/threads/person-picker';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { COLOR_CHOICES, type ColorChoice } from '@/lib/map/color-choice';
import type { ColorMode, Coloring } from '@/lib/map/coloring';
import { EVENT_GROUPS, type EventGroup } from '@/lib/map/pins';
import { cn } from '@/lib/utils';
import { Swatch } from './swatch';
import { useCategoryName } from './use-category-name';

const BAR = 'flex shrink-0 items-center gap-1.5 overflow-x-auto border-b bg-background px-3 md:px-4';

/** A switch that keeps one kind of event. None pressed shows all. */
function Chip({ pressed, onClick, token, pale, count, children }: {
  pressed: boolean; onClick: () => void; token?: string; pale?: boolean; count: number; children: React.ReactNode;
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn('shrink-0 max-md:h-9', pressed && 'border-primary bg-accent text-accent-foreground')}
    >
      {token && <Swatch token={token} pale={pale} />}
      {children}
      <span className={cn('text-xs font-normal tabular-nums', !pressed && 'text-muted-foreground')}>{count}</span>
    </Button>
  );
}

interface MapFiltersProps {
  groups: readonly EventGroup[];
  counts: Record<EventGroup, number>;
  colorMode: ColorMode | null;
  coloring: Coloring | null;
  /** Whether there is a person to see the branches from. */
  hasRoot: boolean;
  /** Events of people not yet shown to belong to the family, which are pale on the map. */
  unconfirmed: number;
  onlyUnconfirmed: boolean;
  active: boolean;
  undatedHidden: number;
  /** Null for readers who can't draw. */
  onDrawArea: (() => void) | null;
  onGroups: (groups: EventGroup[]) => void;
  onColorMode: (choice: ColorChoice) => void;
  onOnlyUnconfirmed: (only: boolean) => void;
  onReset: () => void;
}

export function MapFilters({
  groups, counts, colorMode, coloring, hasRoot, unconfirmed, onlyUnconfirmed, active, undatedHidden,
  onDrawArea, onGroups, onColorMode, onOnlyUnconfirmed, onReset,
}: MapFiltersProps) {
  const t = useTranslations('map');
  /** The list of people opens next and has the focus, which would close it by leaving. */
  const handsFocusOn = useRef(false);
  const tokens = new Map(coloring?.mode === 'events' ? coloring.categories.map((c) => [c.id, c.token]) : []);
  const present = EVENT_GROUPS.filter((g) => counts[g] > 0 || groups.includes(g));
  const toggle = (group: EventGroup) => {
    const next = groups.includes(group) ? groups.filter((g) => g !== group) : [...groups, group];
    onGroups(present.every((g) => next.includes(g)) ? [] : next);
  };
  return (
    <div role="group" aria-label={t('filters.label')} className={cn(BAR, 'h-12 md:h-[45px]')}>
      {present.map((group) => (
        <Chip key={group} pressed={groups.includes(group)} onClick={() => toggle(group)} token={tokens.get(group)} count={counts[group]}>
          {t(`filters.groups.${group}`)}
        </Chip>
      ))}
      {active && (
        <Button variant="ghost" size="sm" className="shrink-0 max-md:h-9" onClick={onReset}>{t('filters.reset')}</Button>
      )}
      {undatedHidden > 0 && (
        <span className="shrink-0 text-xs text-muted-foreground">{t('filters.undatedHidden', { count: undatedHidden })}</span>
      )}
      {/* First on a phone, where the end of the row is out of sight. */}
      <div className="flex shrink-0 items-center gap-1.5 max-md:order-first md:ml-auto md:pl-3">
        <Select
          value={colorMode ?? 'none'}
          onValueChange={(v) => {
            handsFocusOn.current = v === 'branch' && !hasRoot;
            onColorMode(v as ColorChoice);
          }}
        >
          <SelectTrigger size="sm" aria-label={t('color.label')} className="max-md:h-9!">
            <span className="text-muted-foreground">{t('color.label')}</span>
            <SelectValue />
          </SelectTrigger>
          <SelectContent
            align="end"
            onCloseAutoFocus={(e) => {
              if (handsFocusOn.current) e.preventDefault();
              handsFocusOn.current = false;
            }}
          >
            {COLOR_CHOICES.map((mode) => (
              <SelectItem key={mode} value={mode}>{t(`color.modes.${mode}`)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {(unconfirmed > 0 || onlyUnconfirmed) && (
          <Chip pressed={onlyUnconfirmed} onClick={() => onOnlyUnconfirmed(!onlyUnconfirmed)} token="--foreground" pale count={unconfirmed}>
            {t('filters.unconfirmed')}
          </Chip>
        )}
        {onDrawArea && (
          <Button variant="outline" size="sm" className="max-md:hidden" onClick={onDrawArea}>
            <Pentagon aria-hidden /> {t('areas.draw')}
          </Button>
        )}
      </div>
    </div>
  );
}

interface MapLegendProps {
  mode: ColorMode;
  coloring: Coloring | null;
  only: readonly string[];
  rootName: string | null;
  /** The list of people to see the branches from is open. */
  picking: boolean;
  onPicking: (open: boolean) => void;
  onOnly: (ids: string[]) => void;
  onRoot: (personId: string) => void;
  /** The button that joins spellings, for those who may. */
  spellings: React.ReactNode;
}

/** What each color stands for, and a filter by it. */
export function MapLegend({ mode, coloring, only, rootName, picking, onPicking, onOnly, onRoot, spellings }: MapLegendProps) {
  const t = useTranslations('map.color');
  const nameOf = useCategoryName();
  const categories = coloring?.categories ?? [];
  const toggle = (id: string) => {
    const next = only.includes(id) ? only.filter((x) => x !== id) : [...only, id];
    onOnly(categories.every((c) => next.includes(c.id)) ? [] : next);
  };
  return (
    <div role="group" aria-label={t('legend')} className={cn(BAR, 'max-md:h-12 md:min-h-[45px] md:flex-wrap md:py-1.5')}>
      {mode === 'branch' && (
        <Popover open={picking} onOpenChange={onPicking}>
          <PopoverTrigger asChild>
            <Button variant={rootName ? 'ghost' : 'default'} size="sm" className={cn('shrink-0 max-md:h-9', rootName && '-ml-2.5')}>
              {rootName ? t('rootOf', { name: rootName }) : t('chooseRoot')}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80 space-y-2">
            <p className="text-sm">{t('rootHelp')}</p>
            <PersonPicker
              autoFocus
              value={null}
              onChange={(p) => {
                if (!p) return;
                onPicking(false);
                onRoot(p.id);
              }}
            />
          </PopoverContent>
        </Popover>
      )}
      {mode === 'surname' && spellings}
      {categories.map((c) => (
        <Chip key={c.id} pressed={only.includes(c.id)} onClick={() => toggle(c.id)} token={c.token} count={c.count}>
          {nameOf(mode, c)}
        </Chip>
      ))}
      {mode === 'group' && categories.length <= 1 && <p className="shrink-0 text-xs text-muted-foreground">{t('noGroups')}</p>}
    </div>
  );
}

/** Takes the place of the filters while one person's life is on the map. */
export function PathBar({ name, onClose }: { name: string; onClose: () => void }) {
  const t = useTranslations('map.path');
  return (
    <div className={cn(BAR, 'h-12 gap-3 md:h-[45px]')}>
      <Button variant="outline" size="sm" className="shrink-0 max-md:h-9" onClick={onClose}>
        <ArrowLeft aria-hidden /> {t('showAll')}
      </Button>
      <p className="truncate text-sm">{t('of', { name })}</p>
    </div>
  );
}
