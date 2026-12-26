'use client';

import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { AIProposalItem } from '@ancstra/research';
import { RelationshipQuestion } from '@/components/research/shared/relationship-question';
import { SourceLink } from '@/components/research/shared/source-link';
import { Origin, Question, type RowContext } from './inbox-parts';

export function InboxProposal({ item: { proposal }, context }: { item: AIProposalItem; context: RowContext }) {
  const t = useTranslations('inbox.proposal');
  const tc = useTranslations('research.confidence');
  return (
    <RelationshipQuestion
      proposal={proposal}
      heading={(question) => <Question>{question}</Question>}
      origin={(
        <Origin
          context={context}
          parts={[
            proposal.sourceTitle && t.rich('source', {
              title: proposal.sourceTitle,
              link: (chunks) => <SourceLink title={String(chunks)} url={proposal.sourceUrl} />,
            }),
            tc(proposal.confidence),
          ]}
        />
      )}
      onDeclined={(undo) => toast(t('declined'), { action: undo })}
    />
  );
}
