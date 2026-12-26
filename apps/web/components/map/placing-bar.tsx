'use client';

import { useEffect, useEffectEvent, useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { parseCoordinates } from '@/lib/map/coordinates';
import type { MapPlace } from '@/lib/map/map-data';

interface PlacingBarProps {
  place: MapPlace;
  onPlace: (position: { lat: number; lng: number }) => void;
  onCancel: () => void;
}

/** Shown over the map while it waits for a click. Coordinates are the way in without a mouse. */
export function PlacingBar({ place, onPlace, onCancel }: PlacingBarProps) {
  const t = useTranslations('map.placing');
  const [value, setValue] = useState('');
  const [invalid, setInvalid] = useState(false);
  const id = useId();

  const cancel = useEffectEvent(onCancel);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const position = parseCoordinates(value);
        if (position) onPlace(position);
        else setInvalid(true);
      }}
      className="absolute top-3 right-3 left-16 z-10 mx-auto max-w-lg space-y-2 rounded-lg border bg-card p-3 shadow-md"
    >
      <p role="status" className="text-sm font-medium break-words">{t('prompt', { place: place.text })}</p>
      <label htmlFor={id} className="block text-xs text-muted-foreground">{t('coordinates')}</label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={id}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-error` : undefined}
          placeholder={t('placeholder')}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setInvalid(false);
          }}
          className="h-8 min-w-40 flex-1 max-md:h-11"
        />
        <Button type="submit" size="sm" className="h-8 max-md:h-11" disabled={!value.trim()}>{t('save')}</Button>
        <Button type="button" variant="ghost" size="sm" className="h-8 max-md:h-11" onClick={onCancel}>{t('cancel')}</Button>
      </div>
      {invalid && <p id={`${id}-error`} role="alert" className="text-xs text-destructive">{t('invalid')}</p>}
    </form>
  );
}
