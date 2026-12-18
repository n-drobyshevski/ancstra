'use client';

import { Check, Minus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { PersonListItem } from '@ancstra/shared';
import { Progress } from '@/components/ui/progress';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { getCompletenessBreakdown } from '@/lib/persons/completeness';

interface CompletenessCellProps {
  person: PersonListItem;
}

export function CompletenessCell({ person }: CompletenessCellProps) {
  const { items, total } = getCompletenessBreakdown(person);
  const t = useTranslations('persons.completenessCell');
  const tFields = useTranslations('persons.completenessCell.fields');

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          role="group"
          aria-label={t('ariaLabel', { value: total })}
          className="inline-flex items-center gap-2 rounded-sm focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Progress value={total} className="h-1.5 w-12" />
          <span
            aria-hidden="true"
            className="text-xs text-muted-foreground tabular-nums"
          >
            {total}%
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        <div className="flex min-w-[180px] flex-col gap-1.5">
          <div className="font-medium">{t('tooltipTitle', { value: total })}</div>
          <div className="border-t border-current/20" />
          <ul className="flex flex-col gap-0.5">
            {items.map((it) => {
              if (!it.applicable) {
                return (
                  <li
                    key={it.key}
                    className="flex items-center justify-between gap-3 opacity-50"
                  >
                    <span className="flex items-center gap-1.5">
                      <Minus className="size-3" aria-hidden />
                      {tFields(it.key)}
                    </span>
                    <span className="tabular-nums">—</span>
                  </li>
                );
              }
              return (
                <li
                  key={it.key}
                  className="flex items-center justify-between gap-3"
                >
                  <span className="flex items-center gap-1.5">
                    {it.hit ? (
                      <Check className="size-3" aria-hidden />
                    ) : (
                      <X className="size-3 opacity-60" aria-hidden />
                    )}
                    {tFields(it.key)}
                  </span>
                  <span className="tabular-nums">
                    {it.hit ? it.weight : `0/${it.weight}`}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      </TooltipContent>
    </Tooltip>
  );
}
