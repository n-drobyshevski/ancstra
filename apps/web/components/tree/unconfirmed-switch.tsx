'use client';

import { useId, type ComponentProps } from 'react';
import { useTranslations } from 'next-intl';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

/** Marks someone as unconfirmed in an editor, and says what that means. */
export function UnconfirmedSwitch({
  className, ...switchProps
}: Pick<ComponentProps<typeof Switch>, 'checked' | 'onCheckedChange' | 'disabled' | 'className'>) {
  const t = useTranslations('tree.unconfirmed.switch');
  const id = useId();
  return (
    <div className={cn('flex items-start gap-3', className)}>
      <Switch {...switchProps} id={id} aria-describedby={`${id}-hint`} className="mt-0.5" />
      {/* The hint is part of the tap area too, which makes it over 44px high. */}
      <label htmlFor={id} className="min-w-0 cursor-pointer text-sm font-medium">
        {t('label')}
        <span id={`${id}-hint`} className="block text-xs font-normal text-muted-foreground">{t('hint')}</span>
      </label>
    </div>
  );
}
