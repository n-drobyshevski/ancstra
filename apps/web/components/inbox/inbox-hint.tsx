'use client';

import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { HintItem } from '@ancstra/research';
import { getProviderConfig } from '@/components/research/provider-badge';
import { PersonLink } from '@/components/research/shared/person-link';
import { SourceLink } from '@/components/research/shared/source-link';
import { send, useAction } from '@/components/research/shared/use-action';
import { Button } from '@/components/ui/button';
import { Origin, Question, type RowContext } from './inbox-parts';

export function InboxHint({ item, context }: { item: HintItem; context: RowContext }) {
  const t = useTranslations('inbox.hint');
  const tr = useTranslations('research');
  const { pending, run } = useAction();
  const url = `/api/matching/hints/${item.entityId}`;

  const answer = (matchStatus: 'accepted' | 'rejected') => run(() => send(url, { matchStatus }, 'PATCH'), {
    onDone: () => toast(t(matchStatus === 'accepted' ? 'saidYes' : 'saidNo'), {
      action: {
        label: tr('undo'),
        onClick: () => run(() => send(`${url}/reset`, { reason: 'Undone in the inbox' }), { onDone: () => toast(t('undone')) }),
      },
    }),
  });

  const details = [
    item.birthDate && t('born', { date: item.birthDate }),
    item.deathDate && t('died', { date: item.deathDate }),
    item.place,
  ].filter(Boolean).join(', ');
  return (
    <>
      <Question>
        {t.rich('question', { person: () => <PersonLink person={{ id: item.personId, name: item.personName }} /> })}
      </Question>
      <p className="mt-1.5 text-sm wrap-break-word">
        <SourceLink title={item.recordTitle} url={item.recordUrl} />
        {details && `, ${details}`}
      </p>
      <Origin
        context={context}
        parts={[getProviderConfig(item.sourceSystem).label, t('match', { percent: String(Math.round(item.matchScore * 100)) })]}
      />
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="outline" disabled={pending} onClick={() => answer('accepted')}>{t('yes')}</Button>
        <Button variant="ghost" disabled={pending} onClick={() => answer('rejected')}>{t('no')}</Button>
      </div>
    </>
  );
}
