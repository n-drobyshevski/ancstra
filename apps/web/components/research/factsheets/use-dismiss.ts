'use client';

import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { send, type useAction } from '@/components/research/shared/use-action';

/** Set factsheets aside and bring them back. Dismissing offers Undo. */
export function useDismissFactsheets(run: ReturnType<typeof useAction>['run']) {
  const t = useTranslations('factsheet');
  const tr = useTranslations('research');

  const restore = (ids: string[]) => run(async () => {
    for (const id of ids) await send(`/api/research/factsheets/${id}/restore`, { reason: 'Restored on the factsheet page' });
  }, { onDone: () => toast(t('restored')) });

  const dismiss = (ids: string[], onDone?: () => void) => {
    let dismissed: string[] = [];
    run(async () => {
      if (ids.length === 1) {
        await send(`/api/research/factsheets/${ids[0]}`, { status: 'dismissed' }, 'PUT');
        dismissed = ids;
      } else {
        ({ dismissed } = await send<{ dismissed: string[] }>('/api/research/factsheets/batch', { action: 'dismiss', factsheetIds: ids }));
      }
    }, {
      onDone: () => {
        toast(ids.length === 1 ? t('dismissed') : t('list.dismissedMany', { count: dismissed.length }), {
          action: { label: tr('undo'), onClick: () => restore(dismissed) },
        });
        onDone?.();
      },
    });
  };

  return { dismiss, restore };
}
