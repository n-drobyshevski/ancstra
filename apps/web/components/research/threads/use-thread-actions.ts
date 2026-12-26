'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { ThreadStatus } from '@ancstra/research';
import { send } from '@/components/research/shared/use-action';
import { useRouter } from '@/i18n/navigation';
import { reloadActiveThread } from '@/lib/research/active-thread';

/** Save a change to a thread, then update the page and the current-thread bar. */
export function usePatchThread(threadId: string) {
  const router = useRouter();
  return async (body: { title?: string; summary?: string | null; status?: ThreadStatus; reason?: string }) => {
    await send(`/api/research/threads/${threadId}`, body, 'PATCH');
    void reloadActiveThread();
    router.refresh();
  };
}

const NEXT = { paused: 'pause', resolved: 'resolve', abandoned: 'abandon', active: 'reopen' } as const;

/** Props for the dialog that confirms a status change and offers to note why. */
export function useStatusDialog(threadId: string) {
  const t = useTranslations('research.threads');
  const patch = usePatchThread(threadId);
  const [next, setNext] = useState<ThreadStatus>('paused');
  const [open, setOpen] = useState(false);
  const verb = NEXT[next];
  return {
    ask: (status: ThreadStatus) => { setNext(status); setOpen(true); },
    dialog: {
      open,
      onOpenChange: setOpen,
      title: t(`status.${verb}Title`),
      description: t(`status.${verb}Body`),
      reasonLabel: t(`status.${verb}Reason`),
      reasonOptional: true,
      actionLabel: t(verb),
      onConfirm: (reason: string) => patch({ status: next, reason: reason || undefined }),
    },
  };
}
