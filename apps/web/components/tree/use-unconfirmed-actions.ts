'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc/client';
import { ownWriteHeaders } from '@/lib/live/tab';
import { personDetailCache } from '@/lib/tree/person-detail-cache';

const NOBODY: ReadonlySet<string> = new Set();

/** Reasons for refusing a suggested link that have a text of their own. */
const REFUSALS = ['closed', 'person_missing', 'cycle', 'too_many_parents'] as const;

/** Confirm people, mark them as unconfirmed or as not ours, link or remove them. Each says what it did. */
export function useUnconfirmedActions() {
  const t = useTranslations('tree.unconfirmed');
  const router = useRouter();
  const utils = trpc.useUtils();
  const { mutateAsync } = trpc.person.setUnconfirmed.useMutation();
  const { mutateAsync: setRuledOut } = trpc.person.setRuledOut.useMutation();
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

  const bringBack = useCallback(
    async (personIds: readonly string[]) => {
      setBusy(new Set(personIds));
      try {
        const { changed, lost } = await setRuledOut({ personIds: [...personIds], ruledOut: false });
        reload();
        if (changed.length > 0) {
          toast.success(t('toasts.broughtBack', { count: changed.length }), lost > 0 ? { description: t('toasts.linksLost', { count: lost }) } : undefined);
        }
      } catch {
        toast.error(t('toasts.failed'));
      } finally {
        setBusy(NOBODY);
      }
    },
    [reload, setRuledOut, t],
  );

  /** Answers whether it worked, so that a form can stay open when it didn't. */
  const ruleOut = useCallback(
    async (personIds: readonly string[], reason: string) => {
      setBusy(new Set(personIds));
      try {
        const { changed } = await setRuledOut({ personIds: [...personIds], ruledOut: true, reason });
        reload();
        if (changed.length > 0) {
          toast.success(t('toasts.ruledOut', { count: changed.length }), {
            action: { label: t('toasts.undo'), onClick: () => void bringBack(changed) },
          });
        }
        return true;
      } catch {
        toast.error(t('toasts.failed'));
        return false;
      } finally {
        setBusy(NOBODY);
      }
    },
    [bringBack, reload, setRuledOut, t],
  );

  /** Sends a decision about a suggested link. Answers whether it worked. */
  const send = useCallback(
    async (proposalId: string, decision: 'accept' | 'decline' | 'reopen', personId: string) => {
      setBusy(new Set([proposalId, personId]));
      try {
        const res = await fetch(`/api/research/factsheets/${proposalId}/relationship`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...ownWriteHeaders() },
          body: JSON.stringify({ decision }),
        });
        if (!res.ok) {
          const code = ((await res.json().catch(() => null)) as { code?: string } | null)?.code;
          const known = REFUSALS.find((r) => r === code);
          toast.error(known ? t(`suggested.errors.${known}`) : t('toasts.failed'));
          // Somebody may have changed what the page shows.
          if (res.status === 409) reload();
          return false;
        }
        reload();
        return true;
      } catch {
        toast.error(t('toasts.failed'));
        return false;
      } finally {
        setBusy(NOBODY);
      }
    },
    [reload, t],
  );

  /** Adds a suggested link to the tree. `person` is who it was suggested for. */
  const accept = useCallback(
    async (proposalId: string, person: { id: string; name: string }, onSeeOnTree: (id: string) => void) => {
      if (!(await send(proposalId, 'accept', person.id))) return;
      toast.success(t('suggested.accepted', { name: person.name }), {
        action: { label: t('seeOnTree'), onClick: () => onSeeOnTree(person.id) },
      });
    },
    [send, t],
  );

  const reject = useCallback(
    async (proposalId: string, personId: string) => {
      if (!(await send(proposalId, 'decline', personId))) return;
      toast.success(t('suggested.rejected'), {
        action: { label: t('toasts.undo'), onClick: () => void send(proposalId, 'reopen', personId) },
      });
    },
    [send, t],
  );

  return { busy, mark, tell, remove, reload, ruleOut, bringBack, accept, reject };
}
