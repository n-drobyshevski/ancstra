'use client';

import { useId, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { formatGenealogicalDate } from '@ancstra/shared/date-display';
import { parseDateInput } from '@ancstra/shared/date-input';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

export type DateFieldState = 'empty' | 'ok' | 'unreadable' | 'future';

function todaySort(): number {
  const d = new Date();
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}

/** Classify what was typed. A bare year in the current year is not "future". */
export function dateFieldState(text: string): DateFieldState {
  if (!text.trim()) return 'empty';
  const parsed = parseDateInput(text);
  if (!parsed) return 'unreadable';
  return parsed.sort > todaySort() ? 'future' : 'ok';
}

/** The string to store: canonical when readable, as typed otherwise. */
export function dateFieldValue(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  return parseDateInput(trimmed)?.value ?? trimmed;
}

interface DateInputFieldProps {
  id?: string;
  /** Name of the hidden input that carries the stored value. */
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Extra warning shown when the date itself is fine (e.g. death before birth). */
  warning?: string | null;
}

/**
 * Free-text genealogy date. People type "1872", "abt 1850" or "15 марта 1872";
 * the line under the field says how it will be stored. Nothing is rewritten
 * in the input itself, so the cursor never jumps.
 */
export function DateInputField({ id, name, label, value, onChange, warning }: DateInputFieldProps) {
  const t = useTranslations('persons.editor');
  const locale = useLocale();
  const autoId = useId();
  const inputId = id ?? autoId;
  const hintId = `${inputId}-hint`;

  // Half-typed dates ("18") are unreadable for a moment; only complain
  // once the person leaves the field.
  const [focused, setFocused] = useState(false);
  const state = dateFieldState(value);
  const stored = dateFieldValue(value);

  let hint: string;
  let tone: 'muted' | 'warn' | 'error' = 'muted';
  if (state === 'empty' || (focused && state === 'unreadable')) {
    hint = t('dateHelp');
  } else if (state === 'unreadable') {
    hint = t('dateUnreadable');
    tone = 'warn';
  } else if (state === 'future') {
    hint = t('dateFuture');
    tone = 'error';
  } else if (warning) {
    hint = warning;
    tone = 'warn';
  } else {
    hint = t('dateReadsAs', { date: formatGenealogicalDate(stored, locale) });
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor={inputId}>{label}</Label>
      <input type="hidden" name={name} value={stored} />
      <Input
        id={inputId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={t('datePlaceholder')}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="next"
        aria-describedby={hintId}
        aria-invalid={state === 'future' || undefined}
      />
      <p
        id={hintId}
        className={cn(
          'text-xs leading-snug',
          tone === 'muted' && 'text-muted-foreground',
          tone === 'warn' && 'text-status-warning-text',
          tone === 'error' && 'text-destructive',
        )}
      >
        {hint}
      </p>
    </div>
  );
}
