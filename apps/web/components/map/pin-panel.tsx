'use client';

import { ArrowLeft, Route } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import type { MapPlace } from '@/lib/map/map-data';
import type { Pin } from '@/lib/map/pins';
import { useEventLine } from './event-line';

interface PinPanelProps {
  pin: Pin;
  people: Record<string, string>;
  canEdit: boolean;
  onBack: () => void;
  onShowPath: (personId: string) => void;
  onMove: (place: MapPlace) => void;
  onRemove: (place: MapPlace) => void;
}

/** One spot: how it was found, and everything that happened there. */
export function PinPanel({ pin, people, canEdit, onBack, onShowPath, onMove, onRemove }: PinPanelProps) {
  const t = useTranslations('map.panel');
  const eventLine = useEventLine();
  const nameOf = (id: string) => people[id] || t('unnamed');
  return (
    <>
      <div className="shrink-0 border-b px-2 py-1.5">
        <Button variant="ghost" size="sm" className="max-md:h-11" onClick={onBack}>
          <ArrowLeft aria-hidden /> {t('back')}
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="space-y-3 border-b px-4 py-3">
          {pin.places.map((place, i) => (
            <div key={place.key} className="space-y-1">
              {i === 0 ? (
                <h2 className="text-base font-semibold break-words">{place.text}</h2>
              ) : (
                <p className="text-sm break-words">
                  <span className="text-muted-foreground">{t('alsoWritten')}: </span>{place.text}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                {place.location?.matchedName ? t('foundAs', { name: place.location.matchedName }) : t('setByHand')}
              </p>
              {canEdit && (
                <div className="-ml-2.5 flex gap-1">
                  <Button variant="ghost" size="sm" className="max-md:h-11" onClick={() => onMove(place)}>{t('movePin')}</Button>
                  <Button variant="ghost" size="sm" className="max-md:h-11" onClick={() => onRemove(place)}>{t('removePin')}</Button>
                </div>
              )}
            </div>
          ))}
        </div>
        <ul className="divide-y">
          {pin.events.map((event) => (
            <li key={event.id} className="px-4 py-2">
              <p className="text-xs text-muted-foreground">{eventLine(event)}</p>
              {event.personIds.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onShowPath(id)}
                  aria-label={t('showPath', { name: nameOf(id) })}
                  className="group -mx-2 flex min-h-9 w-[calc(100%+1rem)] items-center gap-2 rounded-md px-2 text-left text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11"
                >
                  <span className="min-w-0 flex-1 truncate">{nameOf(id)}</span>
                  <Route className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </button>
              ))}
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
