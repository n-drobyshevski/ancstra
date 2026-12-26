'use client';

import { useTranslations } from 'next-intl';
import { EditableText } from '@/components/research/shared/editable-text';
import { send } from '@/components/research/shared/use-action';

export function RecordNotes({ id, notes }: { id: string; notes: string | null }) {
  const t = useTranslations('research.records.notes');
  return (
    <EditableText
      text={notes}
      labels={{ title: t('title'), empty: t('empty'), add: t('add'), edit: t('edit'), field: t('title') }}
      onSave={(text) => send(`/api/research/items/${id}`, { notes: text }, 'PATCH')}
    />
  );
}
