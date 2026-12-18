'use client';

import { useId, useRef, type KeyboardEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

export type Sex = 'M' | 'F' | 'U';
const SEXES: readonly Sex[] = ['M', 'F', 'U'];

/**
 * Male / female / unknown as a segmented radio group. Used by the person
 * form, the person page's vitals editor and the tree's inline editor.
 */
export function SexControl({
  value,
  onChange,
  name,
  disabled,
  className,
  labelledBy,
}: {
  value: Sex;
  onChange: (v: Sex) => void;
  /** Also submit the value in a plain form under this name. */
  name?: string;
  disabled?: boolean;
  className?: string;
  /** Id of a label rendered by the caller; the control then shows none. */
  labelledBy?: string;
}) {
  const t = useTranslations('persons.editor');
  const labelId = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  // Radio-group keyboard model: arrows move and select, Tab leaves the group.
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return;
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (SEXES.indexOf(value) + step + SEXES.length) % SEXES.length;
    onChange(SEXES[next]);
    refs.current[next]?.focus();
  }

  return (
    <div className={cn(!labelledBy && 'space-y-1.5', className)}>
      {!labelledBy && <Label id={labelId}>{t('sex')}</Label>}
      {name && <input type="hidden" name={name} value={value} />}
      <div
        role="radiogroup"
        aria-labelledby={labelledBy ?? labelId}
        aria-disabled={disabled || undefined}
        onKeyDown={onKeyDown}
        className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1 md:inline-grid md:w-auto"
      >
        {SEXES.map((s, i) => {
          const active = value === s;
          return (
            <button
              key={s}
              ref={(el) => { refs.current[i] = el; }}
              type="button"
              role="radio"
              aria-checked={active}
              tabIndex={active ? 0 : -1}
              disabled={disabled}
              onClick={() => onChange(s)}
              className={cn(
                'h-11 rounded-md px-4 text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60 md:h-7',
                active
                  ? 'bg-background text-foreground shadow-sm ring-1 ring-foreground/10'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t(`sexValues.${s}`)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
