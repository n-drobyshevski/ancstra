'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { EllipsisIcon } from 'lucide-react';
import type { ThreadStatus } from '@ancstra/research';
import { ReverseActionDialog } from '@/components/inbox/reverse-action-dialog';
import { InlineTitle } from '@/components/research/shared/inline-title';
import { ThreadStatusLabel } from '@/components/research/shared/status-label';
import { useAction } from '@/components/research/shared/use-action';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useActiveThread } from '@/lib/research/active-thread';
import { usePatchThread, useStatusDialog } from './use-thread-actions';

export function ThreadHeading({ thread }: { thread: { id: string; title: string; status: ThreadStatus } }) {
  const t = useTranslations('research.threads');
  const { thread: current, loading, setActive } = useActiveThread();
  const { pending, run } = useAction();
  const patch = usePatchThread(thread.id);
  const { ask, dialog } = useStatusDialog(thread.id);
  const [renaming, setRenaming] = useState(false);
  const open = thread.status === 'active';
  const isCurrent = current?.id === thread.id;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <InlineTitle
          title={thread.title}
          label={t('titleLabel')}
          editing={renaming}
          onClose={() => setRenaming(false)}
          onSave={(title) => patch({ title })}
          refresh={false}
          after={!open && <ThreadStatusLabel status={thread.status} />}
        />
        {!renaming && (
          <div className="flex shrink-0 items-center gap-2">
            {open && !loading && (
              <Button
                variant={isCurrent ? 'outline' : 'default'}
                disabled={pending}
                onClick={() => run(() => setActive(isCurrent ? null : thread.id), { refresh: false })}
              >
                {t(isCurrent ? 'current.stop' : 'current.start')}
              </Button>
            )}
            {!open && <Button variant="outline" onClick={() => ask('active')}>{t('reopen')}</Button>}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label={t('actions')}><EllipsisIcon aria-hidden /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setRenaming(true)}>{t('rename')}</DropdownMenuItem>
                {open && <DropdownMenuItem onSelect={() => ask('paused')}>{t('pause')}</DropdownMenuItem>}
                {thread.status !== 'resolved' && <DropdownMenuItem onSelect={() => ask('resolved')}>{t('resolve')}</DropdownMenuItem>}
                {thread.status !== 'abandoned' && <DropdownMenuItem onSelect={() => ask('abandoned')}>{t('abandon')}</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>
      <ReverseActionDialog {...dialog} />
    </div>
  );
}
