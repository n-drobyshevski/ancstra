'use client';

import { AlertTriangle, Pencil, Trash2, Flag } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { ConfidenceChip } from '@/components/confidence/confidence-chip';
import type { Confidence } from '@ancstra/db';

const EVENT_DOT_COLORS: Record<string, string> = {
  birth: 'border-green-500 bg-green-500/20',
  death: 'border-gray-400 bg-gray-400/20',
  marriage: 'border-pink-500 bg-pink-500/20',
  divorce: 'border-orange-400 bg-orange-400/20',
  census: 'border-blue-400 bg-blue-400/20',
  immigration: 'border-cyan-500 bg-cyan-500/20',
  emigration: 'border-teal-500 bg-teal-500/20',
  residence: 'border-violet-400 bg-violet-400/20',
  burial: 'border-stone-400 bg-stone-400/20',
  christening: 'border-indigo-400 bg-indigo-400/20',
  baptism: 'border-indigo-400 bg-indigo-400/20',
};

/**
 * Event types have names in tree.detail.timeline.types; research facts can
 * carry any type, so anything else is shown as written ("military_rank" →
 * "Military rank").
 */
export function useEventTypeLabel() {
  const tTypes = useTranslations('tree.detail.timeline.types');
  return (type: string) => {
    // A string from the database: check it's a known type before using it as a key.
    const key = type.toLowerCase() as Parameters<typeof tTypes>[0];
    if (tTypes.has(key)) return tTypes(key);
    const words = type.replace(/[_-]+/g, ' ').trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
  };
}

interface TimelineEventProps {
  date: string | null;
  factType: string;
  factValue: string;
  confidence: string;
  sourceName?: string;
  hasConflict?: boolean;
  isLast?: boolean;
  /** 'event' = person event (blue border), 'fact' = research fact (neutral border) */
  entrySource?: 'event' | 'fact';
  /** If true, show edit/delete action buttons */
  editable?: boolean;
  /** True when the underlying row has been marked contested */
  contested?: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
  /** When provided, surface a Dispute button (only useful for event rows). */
  onDispute?: () => void;
}

export function TimelineEvent({
  date,
  factType,
  factValue,
  confidence,
  sourceName,
  hasConflict,
  isLast,
  entrySource = 'fact',
  editable,
  contested,
  onEdit,
  onDelete,
  onDispute,
}: TimelineEventProps) {
  const isEvent = entrySource === 'event';
  const t = useTranslations('persons.detail.timeline');
  const typeLabel = useEventTypeLabel()(factType);

  return (
    <div className="group relative flex gap-4 pb-6 last:pb-0 -mx-2 px-2 rounded-lg transition-colors duration-150 hover:bg-muted/30">
      {/* Vertical line + dot */}
      <div className="flex flex-col items-center">
        <div
          className={cn(
            'relative z-10 mt-1 size-3 shrink-0 rounded-full border-2',
            hasConflict
              ? 'border-destructive bg-destructive/20'
              : EVENT_DOT_COLORS[factType.toLowerCase()] ?? (isEvent ? 'border-blue-500 bg-blue-500/20' : 'border-primary bg-primary/20'),
          )}
        >
          {hasConflict && (
            <AlertTriangle className="absolute -right-1.5 -top-1.5 size-3 text-destructive" />
          )}
        </div>
        {!isLast && (
          <div className="w-0.5 flex-1 bg-border/70" />
        )}
      </div>

      {/* Content */}
      <div className="min-w-0 flex-1 space-y-0.5 pb-2">
        {date && (
          <p className="text-xs font-medium text-muted-foreground">{date}</p>
        )}
        <div className="flex items-center gap-2">
          <p className="text-sm font-semibold">{typeLabel}</p>
          {(editable || onDispute) && (
            <div className="flex gap-1 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
              {editable && (
                <>
                  <Button variant="ghost" size="icon" className="size-9 md:size-6" onClick={onEdit} aria-label={t('edit', { type: typeLabel })}>
                    <Pencil className="size-3.5 md:size-3" aria-hidden />
                  </Button>
                  <Button variant="ghost" size="icon" className="size-9 text-destructive md:size-6" onClick={onDelete} aria-label={t('delete', { type: typeLabel })}>
                    <Trash2 className="size-3.5 md:size-3" aria-hidden />
                  </Button>
                </>
              )}
              {onDispute && !contested && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-9 text-amber-500 hover:text-amber-400 md:size-6"
                  onClick={onDispute}
                  title={t('dispute', { type: typeLabel })}
                  aria-label={t('dispute', { type: typeLabel })}
                >
                  <Flag className="size-3.5 md:size-3" aria-hidden />
                </Button>
              )}
            </div>
          )}
          {contested && (
            <Badge variant="destructive" className="text-[10px]">
              {t('disputed')}
            </Badge>
          )}
        </div>
        <p className="text-sm text-foreground/80">{factValue}</p>
        <div className="flex items-center gap-2 pt-0.5">
          {sourceName && (
            <span className="text-xs text-muted-foreground truncate max-w-[200px]">
              {sourceName}
            </span>
          )}
          {isEvent && (
            <Badge variant="outline" className="text-[10px] border-blue-500/50 text-blue-600">
              {t('eventBadge')}
            </Badge>
          )}
          <ConfidenceChip band={(confidence as Confidence) ?? 'unknown'} />
        </div>
      </div>
    </div>
  );
}
