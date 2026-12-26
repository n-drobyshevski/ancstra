'use client';

import { useTranslations } from 'next-intl';
import { EditableText } from '@/components/research/shared/editable-text';
import { usePatchThread } from './use-thread-actions';

/** What the thread has established so far, in the researcher's words. */
export function ThreadFindings({ threadId, summary }: { threadId: string; summary: string | null }) {
  const t = useTranslations('research.threads.summary');
  const patch = usePatchThread(threadId);
  return (
    <EditableText
      text={summary}
      labels={{ title: t('title'), empty: t('empty'), add: t('add'), edit: t('edit'), field: t('label') }}
      onSave={(text) => patch({ summary: text || null })}
      refresh={false}
    />
  );
}
