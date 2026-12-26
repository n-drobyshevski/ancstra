'use client';

import { useTranslations } from 'next-intl';
import { shares, type Coloring } from '@/lib/map/coloring';
import { yearsLabel, type Pin } from '@/lib/map/pins';
import { splitPlaceText } from '@/lib/map/place-text';
import { cn } from '@/lib/utils';
import { Swatch } from './swatch';
import { useCategoryName } from './use-category-name';

const MAX_NAMES = 4;

/** What is under the pointer. The same is in the list, so screen readers skip it. */
export function MapTooltip({ x, y, pins, coloring, only }: { x: number; y: number; pins: Pin[]; coloring: Coloring | null; only: readonly string[] }) {
  const t = useTranslations('map');
  const nameOf = useCategoryName();
  const events = pins.flatMap((p) => p.events);
  const names = [...new Set(pins.map((p) => splitPlaceText(p.title).name))];
  const years = yearsLabel(events);
  const parts = coloring ? shares(events, coloring, only) : [];
  const alone = pins.length === 1;
  const unconfirmed = events.filter((e) => e.unconfirmed).length;
  return (
    <div
      aria-hidden
      className={cn('pointer-events-none absolute z-10 w-max max-w-64 rounded-lg border bg-popover px-3 py-2 text-popover-foreground shadow-md', y < 160 ? 'translate-y-4' : '-translate-y-[calc(100%+0.75rem)]')}
      // Follows the pointer, and stays on the map near its right edge.
      style={{ left: `min(${x + 12}px, calc(100% - 16.5rem))`, top: y }}
    >
      <p className="text-sm font-semibold break-words">{alone ? names[0] : t('tooltip.places', { count: pins.length })}</p>
      {!alone && (
        <p className="text-xs">
          {names.slice(0, MAX_NAMES).join(', ')}
          {names.length > MAX_NAMES && ` ${t('tooltip.more', { count: names.length - MAX_NAMES })}`}
        </p>
      )}
      <p className="text-xs text-muted-foreground tabular-nums">
        {years ? t('panel.eventsIn', { count: events.length, years }) : t('panel.events', { count: events.length })}
      </p>
      {unconfirmed > 0 && <p className="text-xs text-muted-foreground tabular-nums">{t('tooltip.unconfirmed', { count: unconfirmed })}</p>}
      {coloring && (
        <ul className="mt-1 space-y-0.5">
          {coloring.categories.map((c, i) =>
            parts[i]! > 0 ? (
              <li key={c.id} className="flex items-center gap-1.5 text-xs">
                <Swatch token={c.token} /> {nameOf(coloring.mode, c)}
              </li>
            ) : null,
          )}
        </ul>
      )}
    </div>
  );
}
