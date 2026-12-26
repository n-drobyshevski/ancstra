'use client';

import { useEffect, useEffectEvent, useId, useState } from 'react';
import { Pentagon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { TreeGroupColor } from '@ancstra/db/vocab';
import { GroupColorPicker } from '@/components/tree/groups/group-color-picker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { isInside, MAX_AREA_NAME, MIN_CORNERS, type MapArea } from '@/lib/map/areas';
import { yearsLabel, type Pin } from '@/lib/map/pins';
import { PanelBack } from './pin-panel';
import { PlaceText, ROW, ROW_BUTTON } from './place-row';
import { Swatch } from './swatch';

const countIn = (pins: readonly Pin[]) => pins.reduce((n, p) => n + p.events.length, 0);

interface AreaListProps {
  areas: readonly MapArea[];
  pins: readonly Pin[];
  canEdit: boolean;
  onSelect: (areaId: string) => void;
  onDraw: () => void;
}

export function AreaList({ areas, pins, canEdit, onSelect, onDraw }: AreaListProps) {
  const t = useTranslations('map');
  if (areas.length === 0) {
    return (
      <div className="space-y-3 px-4 py-4">
        <p className="text-sm text-muted-foreground">{t('areas.empty')}</p>
        {canEdit && (
          <Button size="sm" className="max-md:h-11" onClick={onDraw}><Pentagon aria-hidden /> {t('areas.draw')}</Button>
        )}
      </div>
    );
  }
  return (
    <>
    <ul className="divide-y border-b">
      {areas.map((area) => (
        <li key={area.id}>
          <button type="button" onClick={() => onSelect(area.id)} className={`${ROW} ${ROW_BUTTON} flex items-baseline gap-2.5`}>
            <Swatch token={`--group-${area.color}`} square />
            <span className="min-w-0 flex-1 text-sm font-medium break-words">{area.name}</span>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {t('panel.events', { count: countIn(pins.filter((p) => isInside(area.corners, p))) })}
            </span>
          </button>
        </li>
      ))}
    </ul>
    {canEdit && (
      <Button variant="outline" size="sm" className="mx-4 my-3 max-md:h-11" onClick={onDraw}><Pentagon aria-hidden /> {t('areas.draw')}</Button>
    )}
    </>
  );
}

interface AreaPanelProps {
  area: MapArea;
  /** Those the filters leave on the map. */
  pins: readonly Pin[];
  /** The place text the area stands for. */
  standsFor: string | null;
  canEdit: boolean;
  onBack: () => void;
  onSelectPin: (pinId: string) => void;
  onHover: (pinId: string | null) => void;
  onEdit: () => void;
  onRemove: () => void;
}

/** One area, and the places inside it. */
export function AreaPanel({ area, pins, standsFor, canEdit, onBack, onSelectPin, onHover, onEdit, onRemove }: AreaPanelProps) {
  const t = useTranslations('map');
  const inside = pins.filter((p) => isInside(area.corners, p));
  const years = yearsLabel(inside.flatMap((p) => p.events));
  const count = countIn(inside);
  return (
    <>
      <PanelBack onClick={onBack}>{t('panel.back')}</PanelBack>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="border-b px-4 py-3">
          <h2 className="flex items-baseline gap-2.5 text-lg leading-snug font-semibold">
            <Swatch token={`--group-${area.color}`} square className="size-3" />
            <span className="min-w-0 break-words">{area.name}</span>
          </h2>
          <p className="text-sm text-muted-foreground tabular-nums">
            {years ? t('panel.eventsIn', { count, years }) : t('panel.events', { count })}
          </p>
          {standsFor && <p className="mt-1 text-xs text-muted-foreground">{t('areas.standsFor', { place: standsFor })}</p>}
          {canEdit && (
            <div className="mt-3 flex gap-2">
              <Button variant="outline" size="sm" className="max-md:h-11" onClick={onEdit}>{t('areas.edit')}</Button>
              <Button variant="ghost" size="sm" className="max-md:h-11" onClick={onRemove}>{t('areas.remove')}</Button>
            </div>
          )}
        </div>
        {inside.length === 0 ? (
          <p className="px-4 py-3 text-sm text-muted-foreground">{t('areas.nothingInside')}</p>
        ) : (
          <ul className="divide-y">
            {inside.map((pin) => (
              <li key={pin.id}>
                <button
                  type="button"
                  onClick={() => onSelectPin(pin.id)}
                  onMouseEnter={() => onHover(pin.id)}
                  onMouseLeave={() => onHover(null)}
                  onFocus={() => onHover(pin.id)}
                  onBlur={() => onHover(null)}
                  className={`${ROW} ${ROW_BUTTON}`}
                >
                  <PlaceText text={pin.title} aside={t('panel.events', { count: pin.events.length })} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

interface AreaFormProps {
  name: string;
  color: TreeGroupColor;
  isNew: boolean;
  standsFor: string | null;
  saving: boolean;
  onColor: (color: TreeGroupColor) => void;
  onSave: (name: string) => void;
  onCancel: () => void;
}

/** Name and color of an outline; its shape is changed on the map. */
export function AreaForm({ name: initial, color, isNew, standsFor, saving, onColor, onSave, onCancel }: AreaFormProps) {
  const t = useTranslations('map.areas');
  const [name, setName] = useState(initial);
  const id = useId();
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onSave(name.trim());
      }}
    >
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">
        <h2 className="text-lg leading-snug font-semibold">{t(isNew ? 'newTitle' : 'editTitle')}</h2>
        <div className="space-y-1.5">
          <label htmlFor={id} className="text-sm font-medium">{t('name')}</label>
          <Input id={id} autoFocus value={name} maxLength={MAX_AREA_NAME} placeholder={t('namePlaceholder')} onChange={(e) => setName(e.target.value)} className="max-md:h-11" />
        </div>
        <div className="space-y-1.5">
          <p id={`${id}-color`} className="text-sm font-medium">{t('color')}</p>
          <GroupColorPicker value={color} onChange={onColor} labelledBy={`${id}-color`} />
        </div>
        {standsFor && <p className="text-sm text-muted-foreground">{t('willStandFor', { place: standsFor })}</p>}
      </div>
      <div className="flex shrink-0 gap-2 border-t px-4 py-3">
        <Button type="submit" size="sm" className="max-md:h-11" disabled={!name.trim() || saving}>{t('save')}</Button>
        <Button type="button" variant="ghost" size="sm" className="max-md:h-11" onClick={onCancel}>{t('cancel')}</Button>
      </div>
    </form>
  );
}

interface OutlineBarProps {
  corners: number;
  closed: boolean;
  /** A corner is picked and may go. */
  canRemoveCorner: boolean;
  onUndo: () => void;
  onFinish: () => void;
  onRemoveCorner: () => void;
  onCancel: () => void;
}

/** Shown over the map while an outline is drawn or changed. */
export function OutlineBar({ corners, closed, canRemoveCorner, onUndo, onFinish, onRemoveCorner, onCancel }: OutlineBarProps) {
  const t = useTranslations('map.areas');
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key === 'Escape') return onCancel();
    if (e.target instanceof HTMLInputElement) return;
    const undo = e.key === 'Backspace' || (e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey));
    if (closed ? (e.key === 'Delete' || e.key === 'Backspace') && canRemoveCorner : undo && corners > 0) {
      e.preventDefault();
      if (closed) onRemoveCorner();
      else onUndo();
    }
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKey(e);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);
  const step = closed ? 'shape' : corners === 0 ? 'first' : corners < MIN_CORNERS ? 'next' : 'close';
  return (
    <div className="absolute top-3 right-3 left-16 z-10 mx-auto flex max-w-xl flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-card py-2 pr-2 pl-3 shadow-md">
      <p role="status" className="min-w-40 flex-1 text-sm">{t(`steps.${step}`)}</p>
      <div className="flex gap-1.5">
        {closed ? (
          canRemoveCorner && <Button size="sm" variant="outline" className="max-md:h-11" onClick={onRemoveCorner}>{t('removeCorner')}</Button>
        ) : (
          <>
            <Button size="sm" variant="outline" className="max-md:h-11" disabled={corners === 0} onClick={onUndo}>{t('undo')}</Button>
            <Button size="sm" className="max-md:h-11" disabled={corners < MIN_CORNERS} onClick={onFinish}>{t('finish')}</Button>
            <Button size="sm" variant="ghost" className="max-md:h-11" onClick={onCancel}>{t('cancel')}</Button>
          </>
        )}
      </div>
    </div>
  );
}
