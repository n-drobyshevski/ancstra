'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import type { PatchDiff } from '@ancstra/research';

type EventKey = 'birth';

/** What updating a person from their factsheet would change, as a list. */
export function PatchDiffView({ diff }: { diff: PatchDiff }) {
  const t = useTranslations('factsheet.diff');
  const { added, modified, unchanged } = diff.events;
  const citations = diff.citations.added;
  const same = unchanged.length + diff.citations.unchanged.length;
  const eventName = (type: string) => (t.has(`event.${type as EventKey}`) ? t(`event.${type as EventKey}`) : type.replace(/_/g, ' '));
  const shown = (v: unknown) => (v == null || v === '' ? t('empty') : String(v));

  return (
    <div className="space-y-3 text-sm">
      {added.length > 0 && (
        <Group title={t('newEvents')}>
          {added.map((ev, i) => (
            <li key={i}>{eventName(ev.eventType)}: {[ev.dateOriginal, ev.placeText].filter(Boolean).join(', ') || t('empty')}</li>
          ))}
        </Group>
      )}
      {modified.length > 0 && (
        <Group title={t('changedEvents')}>
          {/* The sort key follows the date and says nothing to a reader. */}
          {modified.flatMap((ev) => ev.deltas.filter((d) => d.field !== 'dateSort').map((d) => (
            <li key={`${ev.eventId}:${d.field}`}>
              {eventName(ev.eventType)}, {t(d.field === 'placeText' ? 'place' : 'date')}:{' '}
              <del className="text-muted-foreground"><span className="sr-only">{t('was')} </span>{shown(d.before)}</del>{' '}
              <ins className="font-medium no-underline"><span className="sr-only">{t('becomes')} </span>{shown(d.after)}</ins>
            </li>
          )))}
        </Group>
      )}
      {citations.length > 0 && (
        <Group title={t('newCitations')}>{citations.map((c) => <li key={c.researchItemId}>{c.sourceTitle}</li>)}</Group>
      )}
      {added.length + modified.length + citations.length === 0 && <p>{t('nothing')}</p>}
      {same > 0 && <p className="text-xs text-muted-foreground">{t('unchanged', { count: same })}</p>}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="font-medium">{title}</h3>
      <ul className="mt-1 space-y-1">{children}</ul>
    </section>
  );
}
