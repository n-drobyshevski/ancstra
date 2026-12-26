'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { RelationshipProposal } from '@ancstra/research';
import { Button } from '@/components/ui/button';
import { PersonLink } from './person-link';
import { send, useAction } from './use-action';

interface RelationshipQuestionProps {
  proposal: RelationshipProposal;
  heading: (question: ReactNode) => ReactNode;
  origin: ReactNode;
  onDeclined: (undo: { label: string; onClick: () => void }) => void;
}

/** "Is A a parent of B?" with the evidence and both answers. */
export function RelationshipQuestion({ proposal, heading, origin, onDeclined }: RelationshipQuestionProps) {
  const t = useTranslations('inbox.proposal');
  const tr = useTranslations('research');
  const { pending, run } = useAction();
  const { person1, person2, factsheetId } = proposal;
  const decide = (decision: 'accept' | 'decline' | 'reopen') => () =>
    send(`/api/research/factsheets/${factsheetId}/relationship`, { decision });
  const explain = (code: string) => (t.has(`errors.${code as 'closed'}`) ? t(`errors.${code as 'closed'}`) : undefined);

  const answerable = person1.inTree && person2.inTree;
  return (
    <>
      {heading(t.rich(proposal.relation, {
        one: () => <PersonLink person={person1} />,
        two: () => <PersonLink person={person2} />,
      }))}
      {proposal.evidence && (
        <p className="mt-1.5 max-w-prose text-sm whitespace-pre-line wrap-break-word">{proposal.evidence}</p>
      )}
      {origin}
      {!answerable && <p className="mt-2 text-sm">{t('missing')}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {answerable && (
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => run(decide('accept'), { explain, onDone: () => toast.success(t('accepted')) })}
          >
            {t('accept')}
          </Button>
        )}
        <Button
          variant="ghost"
          disabled={pending}
          onClick={() => run(decide('decline'), {
            explain,
            onDone: () => onDeclined({
              label: tr('undo'),
              onClick: () => run(decide('reopen'), { explain, onDone: () => toast(t('reopened')) }),
            }),
          })}
        >
          {t('decline')}
        </Button>
      </div>
    </>
  );
}
