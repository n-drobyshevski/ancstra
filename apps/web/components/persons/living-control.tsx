'use client';

import { useId } from 'react';
import { useTranslations } from 'next-intl';
import { Label } from '@/components/ui/label';
import { SegmentedRadio } from './segmented-radio';

/**
 * Whether someone is alive: worked out from the dates (`null`) unless the
 * family says so. A recorded death date settles it, so nothing is left to choose.
 */
export function LivingControl({
  value,
  onChange,
  deathRecorded = false,
  hint,
  invalid,
  describedBy,
  labelClassName,
}: {
  value: boolean | null;
  onChange: (v: boolean | null) => void;
  deathRecorded?: boolean;
  /** What the dates lead to, shown while they decide. */
  hint: string;
  invalid?: boolean;
  describedBy?: string;
  labelClassName?: string;
}) {
  const t = useTranslations('persons.livingControl');
  const labelId = useId();
  const hintId = useId();
  const choice = deathRecorded ? 'deceased' : value === null ? 'dates' : value ? 'living' : 'deceased';
  return (
    <div className="space-y-1.5">
      <Label id={labelId} className={labelClassName}>{t('label')}</Label>
      <SegmentedRadio
        id="isLiving"
        options={(['dates', 'living', 'deceased'] as const).map((v) => ({ value: v, label: t(`options.${v}`) }))}
        value={choice}
        onChange={(v) => onChange(v === 'dates' ? null : v === 'living')}
        disabled={deathRecorded}
        labelledBy={labelId}
        describedBy={describedBy ? `${hintId} ${describedBy}` : hintId}
        invalid={invalid}
      />
      <p id={hintId} className="text-xs text-muted-foreground">
        {deathRecorded ? t('deathRecorded') : value === null ? hint : t('stated')}
      </p>
    </div>
  );
}
