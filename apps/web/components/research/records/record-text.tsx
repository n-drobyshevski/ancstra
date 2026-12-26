'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { send, useAction } from '@/components/research/shared/use-action';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { AddFactDialog, type FactSubjects } from './add-fact';

const MAX_QUOTE = 2000;

interface RecordTextProps {
  id: string;
  text: string | null;
  snippet: string | null;
  url: string | null;
  subjects: FactSubjects;
}

/** The words of the source. Selecting some of them offers to write down a fact. */
export function RecordText({ id, text, snippet, url, subjects }: RecordTextProps) {
  const t = useTranslations('research.records.text');
  return (
    <section aria-labelledby="text" className="space-y-3">
      <h2 id="text" className="text-lg font-medium">{t('title')}</h2>
      {text
        ? <SelectableText id={id} text={text} subjects={subjects} />
        : <MissingText id={id} snippet={snippet} url={url} />}
    </section>
  );
}

function SelectableText({ id, text, subjects }: { id: string; text: string; subjects: FactSubjects }) {
  const t = useTranslations('research.records.text');
  const box = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<{ quote: string; before: string } | null>(null);
  const [adding, setAdding] = useState<{ quote: string; before: string } | null>(null);

  useEffect(() => {
    const read = () => {
      const selection = document.getSelection();
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
      if (!range || !box.current?.contains(range.commonAncestorContainer)) return setSelected(null);
      const quote = range.toString().trim();
      if (!quote || quote.length > MAX_QUOTE) return setSelected(null);
      const start = range.cloneRange();
      start.selectNodeContents(box.current);
      start.setEnd(range.startContainer, range.startOffset);
      setSelected({ quote, before: start.toString().slice(-80) });
    };
    document.addEventListener('selectionchange', read);
    return () => document.removeEventListener('selectionchange', read);
  }, []);

  return (
    <>
      <div
        ref={box}
        tabIndex={0}
        role="group"
        aria-labelledby="text"
        className="max-h-[32rem] overflow-y-auto rounded-lg border border-border bg-card px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap wrap-break-word outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {text}
      </div>
      {selected && (
        // Stays in sight while a long text is being read, above the phone's tab bar.
        <div className="sticky bottom-3 z-10 flex items-center justify-between gap-3 rounded-lg border border-border bg-popover px-3 py-2 shadow-md max-md:bottom-18">
          <q className="min-w-0 truncate text-sm">{selected.quote}</q>
          {/* Pressing the button must not clear the selection before the click arrives. */}
          <Button className="shrink-0" onPointerDown={(e) => e.preventDefault()} onClick={() => setAdding(selected)}>{t('toFact')}</Button>
        </div>
      )}
      <AddFactDialog
        recordId={id} subjects={subjects} open={adding !== null} from={adding}
        onOpenChange={(open) => { if (!open) setAdding(null); }}
      />
    </>
  );
}

function MissingText({ id, snippet, url }: { id: string; snippet: string | null; url: string | null }) {
  const t = useTranslations('research.records.text');
  const tr = useTranslations('research');
  const { pending, run } = useAction();
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const readPage = () => {
    setProblem(null);
    run(async () => {
      const res = await fetch(`/api/research/items/${id}/read-page`, { method: 'POST' });
      const { error } = await res.json().catch(() => ({ error: null }));
      if (res.ok || res.status === 409) return;
      setProblem(t.has(`problem.${error as 'no_text'}`) ? t(`problem.${error as 'no_text'}`) : tr('failed'));
    });
  };

  return (
    <div className="space-y-3">
      {snippet && <p className="max-w-prose text-sm leading-relaxed wrap-break-word whitespace-pre-line">{snippet}</p>}
      <p className="max-w-prose text-sm text-muted-foreground">{t(snippet ? 'onlySnippet' : 'none')}</p>
      {problem && <p role="alert" className="max-w-prose text-sm">{problem}</p>}
      {draft === null
        ? (
          <div className="flex flex-wrap gap-2">
            {url && <Button variant="outline" disabled={pending} onClick={readPage}>{t(pending ? 'reading' : 'read')}</Button>}
            <Button variant="outline" onClick={() => setDraft('')}>{t('paste')}</Button>
          </div>
        )
        : (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => send(`/api/research/items/${id}`, { text: draft.trim() }, 'PATCH'), { onDone: () => setDraft(null) });
            }}
          >
            <Textarea
              value={draft} onChange={(e) => setDraft(e.target.value)} aria-label={t('pasteField')} placeholder={t('pasteField')}
              rows={8} maxLength={100_000} autoFocus className="max-h-96"
            />
            <div className="flex gap-2">
              <Button type="submit" disabled={!draft.trim() || pending}>{tr(pending ? 'saving' : 'save')}</Button>
              <Button type="button" variant="ghost" onClick={() => setDraft(null)}>{tr('cancel')}</Button>
            </div>
          </form>
        )}
    </div>
  );
}
