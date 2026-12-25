'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';

/** Quotes longer than this get a toggle; shorter ones fit the two clamped lines. */
const LONG_QUOTE = 140;

/**
 * The words of the source that state a fact, as a blockquote line under the
 * fact. Clamped to two lines; the full text is in the title and behind a
 * toggle for long quotes.
 */
export function FactQuote({ quote, className }: { quote: string | null | undefined; className?: string }) {
  const [expanded, setExpanded] = useState(false);
  const text = quote?.trim();
  if (!text) return null;
  const long = text.length > LONG_QUOTE;
  return (
    <div className={cn('mt-1', className)}>
      <blockquote
        aria-label="Quote from the source"
        title={text}
        className={cn(
          'border-l-2 border-border pl-2 text-[11px] italic leading-snug text-muted-foreground',
          long && !expanded && 'line-clamp-2',
        )}
      >
        “{text}”
      </blockquote>
      {long && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="mt-0.5 text-[10px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {expanded ? 'Show less' : 'Show full quote'}
        </button>
      )}
    </div>
  );
}
