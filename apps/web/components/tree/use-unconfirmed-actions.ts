'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc/client';
import { ownWriteHeaders } from '@/lib/live/tab';
import { personDetailCache } from '@/lib/tree/person-detail-cache';

const NOBODY: ReadonlySet<string> = new Set();

/** Confirm people, mark them as unconfirmed, or remove them. Each says what it did. */
export function useUnconfirmedActions() {
  const t = useTranslations('tree.unconfirmed');
  const router = useRouter();
  const utils = trpc.useUtils();
  const { mutateAsync } = trpc.person.setUnconfirmed.useMutation();
  // People an action is running for, so their buttons can wait.
  const [busy, setBusy] = useState(NOBODY);

  const reload = useCallback(() => {
    personDetailCache.invalidateAll();
    // A group called "Unconfirmed" follows the mark.
    void utils.treeGroups.list.invalidate();
    router.refresh();
  }, [router, utils]);

  /** Shows a change of the mark that is already stored, and offers to undo it. */
  const tell = useCallback(
    (changed: readonly string[], unconfirmed: boolean) => {
      reload();
      if (changed.length === 0) return;
      toast.success(t(unconfirmed ? 'toasts.marked' : 'toasts.confirmed', { count: changed.length }), {
        action: {
          label: t('toasts.undo'),
          onClick: () => {
            mutateAsync({ personIds: [...changed], unconfirmed: !unconfirmed }).then(reload, () => toast.error(t('toasts.failed')));
          },
        },
      });
    },
    [mutateAsync, reload, t],
  );

  const mark = useCallback(
    async (personIds: readonly string[], unconfirmed: boolean) => {
      setBusy(new Set(personIds));
      try {
        const { changed } = await mutateAsync({ personIds: [...personIds], unconfirmed });
        tell(changed, unconfirmed);
      } catch {
        toast.error(t('toasts.failed'));
      } finally {
        setBusy(NOBODY);
      }
    },
    [mutateAsync, tell, t],
  );

  const remove = useCallback(
    async (personIds: readonly string[]) => {
      setBusy(new Set(personIds));
      try {
        const res = await fetch('/api/persons/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...ownWriteHeaders() },
          body: JSON.stringify({ action: 'delete', scope: { kind: 'ids', ids: personIds } }),
        });
        if (!res.ok) throw new Error(`status ${res.status}`);
        const { affected } = (await res.json()) as { affected: number };
        reload();
        toast.success(t('toasts.removed', { count: affected }));
      } catch {
        toast.error(t('toasts.failed'));
      } finally {
        setBusy(NOBODY);
      }
    },
    [reload, t],
  );

  return { busy, mark, tell, remove, reload };
}
