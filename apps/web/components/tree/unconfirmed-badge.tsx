'use client';

import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

/** The word for the dashed outline that unconfirmed people have on the tree, or for someone who is not ours. */
export function UnconfirmedBadge({ ruledOut = false, className }: { ruledOut?: boolean; className?: string }) {
  const t = useTranslations('tree.unconfirmed');
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded-sm border border-dashed border-muted-foreground/70 px-1.5 py-px text-[11px] font-medium leading-4 text-muted-foreground',
        className,
      )}
    >
      {t(ruledOut ? 'notOurs.badge' : 'badge')}
    </span>
  );
}
