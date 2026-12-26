'use client';

import { useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAction } from './use-action';

interface InlineTitleProps {
  title: string;
  label: string;
  editing: boolean;
  onClose: () => void;
  onSave: (title: string) => Promise<unknown>;
  /** Pass false when `onSave` refreshes the page itself. */
  refresh?: boolean;
  /** Shown after the title, such as a status. */
  after?: ReactNode;
}

/** A page title that turns into a text field. */
export function InlineTitle({ title, label, editing, onClose, onSave, refresh, after }: InlineTitleProps) {
  return editing
    ? <TitleForm title={title} label={label} onClose={onClose} onSave={onSave} refresh={refresh} />
    : (
      <h1 className="flex min-h-8 min-w-0 flex-1 basis-64 flex-wrap items-center gap-x-2 gap-y-1 text-xl font-semibold">
        <span className="min-w-0 text-pretty wrap-break-word">{title}</span>
        {after}
      </h1>
    );
}

function TitleForm({ title, label, onClose, onSave, refresh }: Pick<InlineTitleProps, 'title' | 'label' | 'onClose' | 'onSave' | 'refresh'>) {
  const t = useTranslations('research');
  const [text, setText] = useState(title);
  const { pending, run } = useAction();
  const trimmed = text.trim();
  return (
    <form
      className="flex w-full flex-wrap gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (trimmed === title) onClose();
        else if (trimmed) run(() => onSave(trimmed), { onDone: onClose, refresh });
      }}
    >
      <Input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
        aria-label={label}
        autoFocus
        className="min-w-0 flex-1 basis-64"
      />
      <Button type="submit" disabled={!trimmed || pending}>{t(pending ? 'saving' : 'save')}</Button>
      <Button type="button" variant="ghost" onClick={onClose}>{t('cancel')}</Button>
    </form>
  );
}
