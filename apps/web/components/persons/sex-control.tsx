'use client';

import { useId } from 'react';
import { useTranslations } from 'next-intl';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { SegmentedRadio } from './segmented-radio';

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

  return (
    <div className={cn(!labelledBy && 'space-y-1.5', className)}>
      {!labelledBy && <Label id={labelId}>{t('sex')}</Label>}
      {name && <input type="hidden" name={name} value={value} />}
      <SegmentedRadio
        options={SEXES.map((s) => ({ value: s, label: t(`sexValues.${s}`) }))}
        value={value}
        onChange={onChange}
        disabled={disabled}
        labelledBy={labelledBy ?? labelId}
      />
    </div>
  );
}
