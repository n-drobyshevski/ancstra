'use client';

import { useTranslations } from 'next-intl';
import { EditableText } from '@/components/research/shared/editable-text';
import { send } from '@/components/research/shared/use-action';

export function FactsheetNotes({ factsheetId, notes }: { factsheetId: string; notes: string | null }) {
  const t = useTranslations('factsheet.notes');
  return (
    <EditableText
      text={notes || null}
      labels={{ title: t('title'), empty: t('none'), add: t('add'), edit: t('edit'), field: t('label') }}
      onSave={(text) => send(`/api/research/factsheets/${factsheetId}`, { notes: text }, 'PUT')}
    />
  );
}
