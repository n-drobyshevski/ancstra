'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { EVENT_GROUPS, type EventGroup } from '@/lib/map/pins';
import { cn } from '@/lib/utils';

interface MapFiltersProps {
  groups: readonly EventGroup[];
  from: number | null;
  to: number | null;
  bounds: { min: number; max: number } | null;
  undatedHidden: number;
  /** While one person's path is shown, all of it is. */
  disabled: boolean;
  onChange: (next: { events?: EventGroup[]; from?: number | null; to?: number | null }) => void;
}

export function MapFilters({ groups, from, to, bounds, undatedHidden, disabled, onChange }: MapFiltersProps) {
  const t = useTranslations('map.filters');
  // Follows the thumb; the map and the address change when it is let go.
  const [dragged, setDragged] = useState<[number, number] | null>(null);
  const years = dragged ?? (bounds ? [Math.max(from ?? bounds.min, bounds.min), Math.min(to ?? bounds.max, bounds.max)] : null);
  const toggle = (group: EventGroup) => {
    const next = groups.includes(group) ? groups.filter((g) => g !== group) : [...groups, group];
    onChange({ events: next.length === EVENT_GROUPS.length ? [] : next });
  };
  const active = groups.length > 0 || from !== null || to !== null;

  return (
    <div
      role="group"
      aria-label={t('label')}
      className="flex h-12 shrink-0 items-center gap-1.5 overflow-x-auto border-b bg-background px-3 md:h-[45px] md:px-4"
    >
      {EVENT_GROUPS.map((group) => (
        <Button
          key={group}
          variant="outline"
          size="sm"
          disabled={disabled}
          aria-pressed={groups.includes(group)}
          onClick={() => toggle(group)}
          className={cn('max-md:h-9', groups.includes(group) && 'border-primary bg-accent text-accent-foreground')}
        >
          {t(`groups.${group}`)}
        </Button>
      ))}
      {bounds && years && bounds.min < bounds.max && (
        <div
          role="group"
          aria-label={t('years', { from: String(years[0]), to: String(years[1]) })}
          className="ml-2 flex shrink-0 items-center gap-3"
        >
          <span className="text-xs tabular-nums text-muted-foreground" aria-hidden>{years[0]}</span>
          <Slider
            className="w-40 lg:w-56"
            min={bounds.min}
            max={bounds.max}
            value={[...years]}
            disabled={disabled}
            thumbLabels={[t('yearFrom'), t('yearTo')]}
            onValueChange={([a, b]) => setDragged([a!, b!])}
            onValueCommit={([a, b]) => {
              setDragged(null);
              onChange({ from: a === bounds.min ? null : a!, to: b === bounds.max ? null : b! });
            }}
          />
          <span className="text-xs tabular-nums text-muted-foreground" aria-hidden>{years[1]}</span>
        </div>
      )}
      {active && !disabled && (
        <Button variant="ghost" size="sm" className="max-md:h-9" onClick={() => onChange({ events: [], from: null, to: null })}>
          {t('reset')}
        </Button>
      )}
      {undatedHidden > 0 && !disabled && (
        <span className="shrink-0 text-xs text-muted-foreground">{t('undatedHidden', { count: undatedHidden })}</span>
      )}
    </div>
  );
}
