'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { XIcon } from 'lucide-react';
import { toast } from 'sonner';
import type { RecordView } from '@ancstra/research';
import { PersonLink } from '@/components/research/shared/person-link';
import { send, useAction } from '@/components/research/shared/use-action';
import { PersonPicker } from '@/components/research/threads/person-picker';
import { Button } from '@/components/ui/button';

/** People the record is about. Those named by a fact stay; the others can be taken off. */
export function RecordPeople({ id, people }: { id: string; people: RecordView['people'] }) {
  const t = useTranslations('research.records.people');
  const tr = useTranslations('research');
  const { pending, run } = useAction();
  const [adding, setAdding] = useState(false);
  const url = `/api/research/items/${id}/persons`;

  const unlink = (personId: string) => run(() => send(url, { personId }, 'DELETE'), {
    onDone: () => toast(t('removed'), { action: { label: tr('undo'), onClick: () => run(() => send(url, { personId })) } }),
  });

  return (
    <section aria-labelledby="people" className="space-y-2">
      <h2 id="people" className="text-sm font-medium">{t('title')}</h2>
      {people.length === 0 && !adding && <p className="text-sm text-muted-foreground">{t('none')}</p>}
      {people.length > 0 && (
        <ul className="space-y-1 text-sm">
          {people.map((p) => (
            <li key={p.id} className="flex min-h-7 items-center justify-between gap-1 max-md:min-h-11">
              <span className="min-w-0"><PersonLink person={p} /></span>
              {p.linked && (
                <Button
                  variant="ghost" size="icon-sm" className="max-md:size-11" disabled={pending}
                  aria-label={t('remove', { name: p.name ?? tr('person.unnamed') })} onClick={() => unlink(p.id)}
                >
                  <XIcon aria-hidden />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding
        ? (
          <div className="space-y-2">
            <PersonPicker
              autoFocus value={null}
              onChange={(p) => { if (p) run(() => send(url, { personId: p.id }), { onDone: () => setAdding(false) }); }}
            />
            <Button variant="ghost" onClick={() => setAdding(false)}>{tr('cancel')}</Button>
          </div>
        )
        : <Button variant="outline" onClick={() => setAdding(true)}>{t('add')}</Button>}
    </section>
  );
}
