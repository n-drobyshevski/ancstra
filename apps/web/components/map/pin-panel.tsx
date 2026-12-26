'use client';

import { ArrowLeft, Ellipsis } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { MapData, MapEvent, MapPlace } from '@/lib/map/map-data';
import type { Coloring } from '@/lib/map/coloring';
import { splitPlaceText } from '@/lib/map/place-text';
import { yearsLabel, type NearbySpot, type Pin } from '@/lib/map/pins';
import { useEventText } from './event-line';
import { Swatch } from './swatch';

export function PanelBack({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <div className="shrink-0 border-b px-2 py-1.5">
      <Button variant="ghost" size="sm" className="max-md:h-11" onClick={onClick}>
        <ArrowLeft aria-hidden /> {children}
      </Button>
    </div>
  );
}

interface PinPanelProps {
  pin: Pin;
  people: MapData['people'];
  coloring: Coloring | null;
  canEdit: boolean;
  /** Pins so close that they may be this place too. */
  nearby: readonly NearbySpot[];
  onBack: () => void;
  onShowPath: (personId: string) => void;
  onMove: (place: MapPlace) => void;
  onRemove: (place: MapPlace) => void;
  onShowArea: (place: MapPlace) => void;
  /** Moves this pin to where that place is. */
  onUseSpot: (place: MapPlace) => void;
}

/** One spot: how it was found, and everything that happened there. */
export function PinPanel({
  pin, people, coloring, canEdit, nearby, onBack, onShowPath, onMove, onRemove, onShowArea, onUseSpot,
}: PinPanelProps) {
  const t = useTranslations('map.panel');
  const eventText = useEventText();
  const years = yearsLabel(pin.events);
  const tokens = new Map(coloring?.categories.map((c) => [c.id, c.token]));

  const row = (event: MapEvent) => {
    const { type, date } = eventText(event);
    return (
      <li key={event.id} className="grid grid-cols-[6.5rem_1fr] gap-x-3 px-4 py-1.5">
        <span className="pt-0.5 text-xs text-muted-foreground tabular-nums">{date}</span>
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {coloring?.of(event).map((id) => <Swatch key={id} token={tokens.get(id)!} pale={event.unconfirmed} />)}
            {event.unconfirmed ? t('unconfirmedType', { type }) : type}
          </p>
          {event.personIds.map((id) => {
            const name = people[id]?.name || t('unnamed');
            return (
              <button
                key={id}
                type="button"
                onClick={() => onShowPath(id)}
                aria-label={t('showPath', { name })}
                className="-mx-1 block max-w-full truncate rounded px-1 text-left text-sm font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-9"
              >
                {name}
              </button>
            );
          })}
        </div>
      </li>
    );
  };

  return (
    <>
      <PanelBack onClick={onBack}>{t('back')}</PanelBack>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="border-b px-4 py-3">
          <h2 className="text-lg leading-snug font-semibold break-words">{splitPlaceText(pin.title).name}</h2>
          <p className="text-sm text-muted-foreground tabular-nums">
            {years ? t('eventsIn', { count: pin.events.length, years }) : t('events', { count: pin.events.length })}
          </p>
          <ul className="mt-3 space-y-2">
            {pin.places.map((place) => (
              <li key={place.key} className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm break-words">{place.text}</p>
                  <p className="text-xs text-muted-foreground">
                    {place.location?.source === 'area'
                      ? t('fromArea', { name: place.location.matchedName ?? '' })
                      : place.location?.matchedName
                        ? t('foundAs', { name: place.location.matchedName })
                        : t('setByHand')}
                  </p>
                </div>
                {canEdit && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" className="-mt-1 max-md:size-11" aria-label={t('pinActions', { place: place.text })}>
                        <Ellipsis aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {place.location?.source === 'area' ? (
                        <>
                          <DropdownMenuItem onSelect={() => onShowArea(place)}>{t('openArea')}</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => onMove(place)}>{t('setPin')}</DropdownMenuItem>
                        </>
                      ) : (
                        <>
                          <DropdownMenuItem onSelect={() => onMove(place)}>{t('movePin')}</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => onRemove(place)}>{t('removePin')}</DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </li>
            ))}
          </ul>
          {canEdit && nearby.map(({ place, metres }) => (
            <div key={place.key} className="mt-3 border-t pt-3 text-sm">
              <p className="break-words">{t('nearby', { place: place.text, metres })}</p>
              <Button variant="outline" size="sm" className="mt-2 max-md:h-11" onClick={() => onUseSpot(place)}>{t('useSpot')}</Button>
            </div>
          ))}
        </div>
        <p className="px-4 pt-3 pb-1 text-xs text-muted-foreground">{t('pathHint')}</p>
        <ul className="pb-3">{pin.events.map(row)}</ul>
      </div>
    </>
  );
}
