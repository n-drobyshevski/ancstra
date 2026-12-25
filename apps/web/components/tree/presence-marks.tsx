'use client';

import { Pencil } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { EditableFieldName } from '@/lib/live/protocol';
import { useVisitors } from './live-updates';

const COLORS = 6;
/** Text on it uses `--presence-foreground`. */
export const presenceColor = (color: number) => `var(--presence-${(color % COLORS) + 1})`;

/**
 * Around a card on the canvas: who else has this person open. Sits outside
 * the card, so it never covers a name, and stays out of exported images.
 */
export function CardVisitors({ personId }: { personId: string }) {
  const t = useTranslations('tree.live');
  const visitors = useVisitors(personId);
  // Whoever is editing matters most, and the pencil must stand by their name.
  const editor = visitors.find((v) => v.fields.length > 0);
  const first = editor ?? visitors[0];
  if (!first) return null;
  const editing = editor !== undefined;
  const names = visitors.map((v) => v.name).join(', ');
  const color = presenceColor(first.color);
  return (
    <div data-no-export className="pointer-events-none absolute -inset-[4px] rounded-[9px] border-2" style={{ borderColor: color }}>
      <span
        title={names}
        className="absolute -left-0.5 bottom-full flex max-w-[calc(100%+4px)] items-center gap-1 rounded-t-md px-1.5 py-0.5 text-[11px] font-medium leading-tight text-(--presence-foreground)"
        style={{ backgroundColor: color }}
      >
        {editing && <Pencil className="size-2.5 shrink-0" aria-hidden />}
        <span className="truncate">{first.name}</span>
        {visitors.length > 1 && <span className="shrink-0">+{visitors.length - 1}</span>}
        <span className="sr-only">{editing ? t('cardEditing') : t('cardOpen')}</span>
      </span>
    </div>
  );
}

/** Under a field in the detail panel: who else is editing it right now. */
export function FieldVisitors({ personId, field }: { personId: string; field: EditableFieldName }) {
  const t = useTranslations('tree.live');
  const locale = useLocale();
  const editors = useVisitors(personId).filter((v) => v.fields.includes(field));
  if (editors.length === 0) return null;
  const names = new Intl.ListFormat(locale).format(editors.map((v) => v.name));
  return (
    <p role="status" className="mt-1 flex items-center gap-1.5 text-xs font-normal text-foreground/80">
      <span className="flex size-4 shrink-0 items-center justify-center rounded-full text-(--presence-foreground)" style={{ backgroundColor: presenceColor(editors[0].color) }}>
        <Pencil className="size-2.5" aria-hidden />
      </span>
      <span className="min-w-0 break-words">{t('fieldEditing', { count: editors.length, names })}</span>
    </p>
  );
}
