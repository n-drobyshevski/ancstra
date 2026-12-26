'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { textLink } from '@/components/research/shared/person-link';
import { cn } from '@/lib/utils';

/** Quotes longer than this get a toggle; shorter ones fit the three clamped lines. */
const LONG_QUOTE = 200;

/** The words of the source that state a fact. Long quotes are cut to three lines until opened. */
export function FactQuote({ quote, className }: { quote: string | null | undefined; className?: string }) {
  const t = useTranslations('factsheet.quote');
  const [expanded, setExpanded] = useState(false);
  const text = quote?.trim();
  if (!text) return null;
  const long = text.length > LONG_QUOTE;
  return (
    <div className={cn('max-w-prose text-sm', className)}>
      <blockquote aria-label={t('label')} className={cn('wrap-break-word text-foreground/80', long && !expanded && 'line-clamp-3')}>
        <q>{text}</q>
      </blockquote>
      {long && (
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)} className={cn(textLink, 'min-h-6 text-xs text-foreground/70')}>
          {t(expanded ? 'less' : 'more')}
        </button>
      )}
    </div>
  );
}
