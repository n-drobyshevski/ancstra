'use client';

import { splitPlaceText } from '@/lib/map/place-text';
import { cn } from '@/lib/utils';

/** Rows far down the list are not laid out until they are near the view. */
export const ROW = 'px-4 py-2 [content-visibility:auto] [contain-intrinsic-height:auto_3.25rem]';
export const ROW_BUTTON =
  'w-full text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-md:min-h-11';

/** The settlement, what was written around it, and what happened there. */
export function PlaceText({ text, aside, className }: { text: string; aside: React.ReactNode; className?: string }) {
  const { name, rest } = splitPlaceText(text);
  return (
    <span className={cn('flex items-baseline gap-3', className)}>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium break-words">{name}</span>
        {rest && <span className="block truncate text-xs text-muted-foreground" title={rest}>{rest}</span>}
      </span>
      <span className="shrink-0 text-right text-xs text-muted-foreground tabular-nums">{aside}</span>
    </span>
  );
}
