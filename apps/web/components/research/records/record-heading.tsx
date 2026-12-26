'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { EllipsisIcon } from 'lucide-react';
import { toast } from 'sonner';
import type { RecordView } from '@ancstra/research';
import { InlineTitle } from '@/components/research/shared/inline-title';
import { send, useAction } from '@/components/research/shared/use-action';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useRouter } from '@/i18n/navigation';

export function RecordHeading({ record }: { record: Pick<RecordView, 'id' | 'title' | 'url' | 'usedBy'> }) {
  const t = useTranslations('research.records');
  const tr = useTranslations('research');
  const router = useRouter();
  const { pending, run } = useAction();
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const url = `/api/research/items/${record.id}`;
  const inUse = record.usedBy > 0;

  const remove = () => run(() => send(url, undefined, 'DELETE'), {
    onDone: () => { toast.success(t('deleted')); router.replace('/research/records'); },
    explain: (code) => (code === 'in_use' ? t('inUse') : undefined),
    refresh: false,
  });

  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
      <InlineTitle
        title={record.title} label={t('titleLabel')} editing={renaming}
        onClose={() => setRenaming(false)} onSave={(title) => send(url, { title }, 'PATCH')}
      />
      {!renaming && (
        <div className="flex shrink-0 items-center gap-2">
          {record.url && <Button asChild><a href={record.url} target="_blank" rel="noreferrer">{t('openPage')}</a></Button>}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon" aria-label={t('actions')}><EllipsisIcon aria-hidden /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setRenaming(true)}>{t('rename')}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setDeleting(true)}>{t('delete')}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(inUse ? 'cannotDelete' : 'deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t(inUse ? 'inUse' : 'deleteBody')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{inUse ? t('understood') : tr('cancel')}</AlertDialogCancel>
            {!inUse && <AlertDialogAction variant="destructive" disabled={pending} onClick={remove}>{t('delete')}</AlertDialogAction>}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
