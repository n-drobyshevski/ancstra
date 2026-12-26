'use client';

import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { MapData, MapEvent } from '@/lib/map/map-data';
import type { PersonPath } from '@/lib/map/pins';
import { splitPlaceText } from '@/lib/map/place-text';
import { cn } from '@/lib/utils';
import { useEventText } from './event-line';

interface PathPanelProps {
  data: MapData;
  personId: string;
  path: PersonPath;
  selectedId: string | null;
  hoveredId: string | null;
  onSelect: (pinId: string) => void;
  onHover: (pinId: string | null) => void;
}

/** One person's life as an itinerary, with the numbers the map uses. */
export function PathPanel({ data, personId, path, selectedId, hoveredId, onSelect, onHover }: PathPanelProps) {
  const t = useTranslations('map');
  const eventText = useEventText();
  const textOf = new Map(data.places.map((p) => [p.key, p.text]));
  const stops = path.steps.filter((s) => s.number !== null && s.km !== null).length + (path.pins.length > 0 ? 1 : 0);

  const eventList = (events: readonly MapEvent[]) => (
    <span className="mt-0.5 block space-y-0.5">
      {events.map((e) => {
        const { type, date } = eventText(e);
        return <span key={e.id} className="block text-xs text-muted-foreground tabular-nums">{type}, {date}</span>;
      })}
    </span>
  );

  return (
    <>
      <div className="shrink-0 border-b px-4 py-3">
        <h2 className="text-lg leading-snug font-semibold break-words">{data.people[personId]?.name || t('panel.unnamed')}</h2>
        <p className="text-sm text-muted-foreground tabular-nums">
          {path.km >= 1 ? t('path.summary', { count: stops, km: Math.round(path.km) }) : t('path.stops', { count: stops })}
        </p>
        <Link href={`/persons/${personId}`} className="text-sm text-primary underline-offset-4 hover:underline">{t('path.openPerson')}</Link>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-2">
        <ol>
          {path.steps.map((step, i) => {
            const { name, rest } = splitPlaceText(textOf.get(step.placeKey) ?? '');
            const { pin } = step;
            const last = i === path.steps.length - 1;
            const body = (
              <>
                <span
                  className={cn(
                    'relative z-10 mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums',
                    !pin ? 'border-2 border-dashed border-muted-foreground bg-background' : pin.id === selectedId ? 'bg-foreground text-background' : 'bg-primary text-primary-foreground',
                  )}
                >
                  {step.number}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium break-words">{name}</span>
                  {rest && <span className="block truncate text-xs text-muted-foreground" title={rest}>{rest}</span>}
                  {!pin && <span className="block text-xs">{t('path.noPin')}</span>}
                  {eventList(step.events)}
                </span>
              </>
            );
            return (
              <li key={i} className="relative">
                {step.km !== null && step.km >= 1 && (
                  <p className="py-1 pl-14 text-xs text-muted-foreground tabular-nums">{t('path.km', { km: Math.round(step.km) })}</p>
                )}
                {/* Joins the numbers, in the color of the line on the map. */}
                {path.steps.length > 1 && (
                  <span
                    aria-hidden
                    className={cn(
                      'pointer-events-none absolute left-[calc(1.75rem-1px)] w-0.5 bg-[var(--tree-coloring-surname-border)]',
                      i === 0 ? 'top-4' : 'top-0',
                      last ? (step.km !== null && step.km >= 1 ? 'h-10' : 'h-4') : 'bottom-0',
                    )}
                  />
                )}
                {pin ? (
                  <button
                    type="button"
                    aria-pressed={pin.id === selectedId}
                    onClick={() => onSelect(pin.id)}
                    onMouseEnter={() => onHover(pin.id)}
                    onMouseLeave={() => onHover(null)}
                    onFocus={() => onHover(pin.id)}
                    onBlur={() => onHover(null)}
                    className={cn(
                      'flex w-full gap-3 px-4 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                      (pin.id === selectedId || pin.id === hoveredId) && 'bg-accent',
                    )}
                  >
                    {body}
                  </button>
                ) : (
                  <div className="flex gap-3 px-4 py-1.5">{body}</div>
                )}
              </li>
            );
          })}
        </ol>
        {path.undated.length > 0 && (
          <>
            <h3 className="mt-3 border-t px-4 pt-3 pb-1 text-sm font-medium">{t('path.undated')}</h3>
            <ul>
              {path.undated.map((e) => (
                <li key={e.id} className="px-4 py-1.5">
                  <p className="text-sm break-words">{textOf.get(e.placeKey)}</p>
                  <p className="text-xs text-muted-foreground">{eventText(e).type}</p>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </>
  );
}
