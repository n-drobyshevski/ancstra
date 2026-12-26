'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useAction } from './use-action';

interface EditableTextProps {
  text: string | null;
  labels: { title: string; empty: string; add: string; edit: string; field: string };
  onSave: (text: string) => Promise<unknown>;
  /** The save already refreshes the page. */
  refresh?: boolean;
}

/** A section of prose with an editor behind a button. */
export function EditableText({ text, labels, onSave, refresh }: EditableTextProps) {
  const t = useTranslations('research');
  const id = useId();
  const { pending, run } = useAction();
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <section aria-labelledby={id} className="space-y-2">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <h2 id={id} className="text-lg font-medium">{labels.title}</h2>
        {draft === null && text && <Button variant="ghost" onClick={() => setDraft(text)}>{labels.edit}</Button>}
      </div>
      {draft !== null && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => onSave(draft.trim()), { onDone: () => setDraft(null), refresh });
          }}
        >
          <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} aria-label={labels.field} rows={6} autoFocus />
          <div className="flex gap-2">
            <Button type="submit" disabled={pending}>{t(pending ? 'saving' : 'save')}</Button>
            <Button type="button" variant="ghost" onClick={() => setDraft(null)}>{t('cancel')}</Button>
          </div>
        </form>
      )}
      {draft === null && text && (
        <p className="max-w-prose text-sm leading-relaxed whitespace-pre-line wrap-break-word">{text}</p>
      )}
      {draft === null && !text && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground">{labels.empty}</p>
          <Button variant="outline" onClick={() => setDraft('')}>{labels.add}</Button>
        </div>
      )}
    </section>
  );
}
