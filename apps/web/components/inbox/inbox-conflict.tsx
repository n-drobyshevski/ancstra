'use client';

import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { ConflictItem } from '@ancstra/research';
import { ConflictChoice } from '@/components/research/shared/conflict-choice';
import { useFactTypeLabel } from '@/components/research/shared/labels';
import { PersonLink } from '@/components/research/shared/person-link';
import { send, useAction } from '@/components/research/shared/use-action';
import { Origin, Question, type RowContext } from './inbox-parts';

export function InboxConflict({ item, context }: { item: ConflictItem; context: RowContext }) {
  const t = useTranslations('inbox.conflict');
  const tr = useTranslations('research.conflict');
  const locale = useLocale();
  const field = useFactTypeLabel()(item.factType);
  const { pending, run } = useAction();
  return (
    <>
      <Question>
        {t.rich('question', {
          field: field.toLocaleLowerCase(locale),
          person: () => <PersonLink person={{ id: item.personId, name: item.personName }} />,
        })}
      </Question>
      <Origin context={context} />
      <div className="mt-3 max-w-prose">
        <ConflictChoice
          factType={item.factType}
          options={item.facts}
          pending={pending}
          label={tr('choose')}
          onKeep={(acceptedFactId, rejectedFactIds) => run(
            () => send('/api/research/conflicts/resolve', { acceptedFactId, rejectedFactIds }),
            { onDone: () => toast.success(tr('kept')), explain: () => tr('stale') },
          )}
        />
      </div>
    </>
  );
}
