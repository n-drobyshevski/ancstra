'use client';

import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { RelationshipProposal } from '@ancstra/research';
import { RelationshipQuestion } from '@/components/research/shared/relationship-question';

/** A factsheet that asks about two people in the tree has one thing to do: answer it. */
export function FactsheetProposal({ proposal }: { proposal: RelationshipProposal }) {
  const t = useTranslations('inbox.proposal');
  return (
    <section aria-labelledby="question">
      <RelationshipQuestion
        proposal={proposal}
        heading={(question) => <h2 id="question" className="text-base font-medium text-pretty">{question}</h2>}
        origin={null}
        onDeclined={(undo) => toast(t('declined'), { action: undo })}
      />
    </section>
  );
}
