'use client';

import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import type { MapData, MapEvent } from '@/lib/map/map-data';
import { lifeEvents, type Pin } from '@/lib/map/pins';
import { cn } from '@/lib/utils';
import { useEventLine } from './event-line';

interface PathPanelProps {
  data: MapData;
  personId: string;
  pins: readonly Pin[];
  selectedId: string | null;
  onSelect: (pinId: string) => void;
  onClose: () => void;
}

/** One person's life in places, in the order the numbers on the map follow. */
export function PathPanel({ data, personId, pins, selectedId, onSelect, onClose }: PathPanelProps) {
  const t = useTranslations('map');
  const eventLine = useEventLine();
  const { dated, undated } = lifeEvents(data.events, personId);
  const placeText = new Map(data.places.map((p) => [p.key, p.text]));
  const pinOf = new Map(pins.flatMap((pin) => pin.events.map((e) => [e.id, pin] as const)));

  const row = (event: MapEvent) => {
    const pin = pinOf.get(event.id);
    const body = (
      <>
        <span className="text-xs text-muted-foreground">{eventLine(event)}</span>
        <span className="text-sm break-words">{placeText.get(event.placeKey)}</span>
        {!pin && <span className="text-xs text-muted-foreground">{t('path.noPin')}</span>}
      </>
    );
    return (
      <li key={event.id}>
        {pin ? (
          <button
            type="button"
            aria-pressed={pin.id === selectedId}
            onClick={() => onSelect(pin.id)}
            className={cn(
              'flex w-full flex-col items-start px-4 py-2 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
              pin.id === selectedId && 'bg-accent',
            )}
          >
            {body}
          </button>
        ) : (
          <div className="flex flex-col px-4 py-2">{body}</div>
        )}
      </li>
    );
  };

  return (
    <>
      <div className="flex shrink-0 items-start gap-2 border-b px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold">{data.people[personId] || t('panel.unnamed')}</h2>
          <p className="text-xs text-muted-foreground">{t('path.stops', { count: dated.length + undated.length })}</p>
          <Link href={`/persons/${personId}`} className="text-sm text-primary underline-offset-4 hover:underline">
            {t('path.openPerson')}
          </Link>
        </div>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label={t('path.close')}>
          <X aria-hidden />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <ol className="divide-y">{dated.map(row)}</ol>
        {undated.length > 0 && (
          <>
            <h3 className="border-t bg-muted/50 px-4 py-1.5 text-xs font-medium text-muted-foreground">{t('path.undated')}</h3>
            <ul className="divide-y">{undated.map(row)}</ul>
          </>
        )}
      </div>
    </>
  );
}
