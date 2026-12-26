'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { EllipsisIcon } from 'lucide-react';
import { toast } from 'sonner';
import type { FactsheetView, PatchDiff } from '@ancstra/research';
import { RepromoteDirtyModal } from '@/components/factsheets/repromote-dirty-modal';
import { ReverseActionDialog } from '@/components/inbox/reverse-action-dialog';
import { InlineTitle } from '@/components/research/shared/inline-title';
import { FactsheetStatusLabel } from '@/components/research/shared/status-label';
import { ActionError, send, useAction } from '@/components/research/shared/use-action';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AddToTreeDialog } from './add-to-tree-dialog';
import { ClusterUnmergeDialog } from './cluster-unmerge-dialog';
import { useDismissFactsheets } from './use-dismiss';

type HeadingSheet = Pick<FactsheetView, 'id' | 'title' | 'status' | 'cluster' | 'treeCluster' | 'relatives' | 'linkProblems'> & {
  /** Why it cannot go into the tree yet. */
  blocked: 'noFacts' | 'conflicts' | null;
  isProposal: boolean;
};

export function FactsheetHeading({ sheet }: { sheet: HeadingSheet }) {
  const t = useTranslations('factsheet');
  const tr = useTranslations('research');
  const { pending, run } = useAction();
  const { dismiss, restore } = useDismissFactsheets(run);
  const [dialog, setDialog] = useState<'add' | 'takeOut' | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [dirty, setDirty] = useState<{ diff: PatchDiff; diffHash: string } | null>(null);
  const url = `/api/research/factsheets/${sheet.id}`;
  const open = sheet.status === 'draft' || sheet.status === 'ready';

  const setStatus = (status: 'draft' | 'ready') => run(() => send(url, { status }, 'PUT'), {
    explain: (code) => (code === 'not_ready' ? t('notReady') : undefined),
  });

  const updatePerson = () => run(async () => {
    try {
      await send(`${url}/promote`, { reason: 'Updated from the factsheet' });
      toast.success(t('update.done'));
    } catch (err) {
      if (!(err instanceof ActionError) || err.code !== 'PersonDirty') throw err;
      setDirty(err.data as { diff: PatchDiff; diffHash: string });
    }
  }, { explain: (code) => (code.startsWith('Legacy') ? t('update.legacy') : undefined) });

  const takeOut = async (reason: string, path: 'unmerge' | 'unmerge-cluster') => {
    try {
      await send(`${url}/${path}`, { reason });
    } catch (err) {
      const code = err instanceof ActionError ? err.code : null;
      if (code !== 'dirty' && code !== 'LegacyClusterNotSupported') throw err;
      toast.error(t(code === 'dirty' ? 'takeOut.dirty' : 'takeOut.legacy'));
      return;
    }
    toast.success(t('takeOut.done'));
    run(async () => {});
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <InlineTitle
          title={sheet.title}
          label={t('titleLabel')}
          editing={renaming}
          onClose={() => setRenaming(false)}
          onSave={async (title) => { await send(url, { title }, 'PUT'); }}
          after={<FactsheetStatusLabel status={sheet.status} />}
        />
        {!renaming && !sheet.isProposal && (
          <div className="flex shrink-0 items-center gap-2">
            {open && (
              <Button disabled={pending || sheet.blocked !== null} aria-describedby={sheet.blocked ? 'add-blocked' : undefined} onClick={() => setDialog('add')}>
                {t('add.button')}
              </Button>
            )}
            {sheet.status === 'dismissed' && (
              <Button variant="outline" disabled={pending} onClick={() => restore([sheet.id])}>{t('restore')}</Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label={t('actionsLabel')}><EllipsisIcon aria-hidden /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-auto">
                <DropdownMenuItem onSelect={() => setRenaming(true)}>{t('rename')}</DropdownMenuItem>
                {sheet.status === 'draft' && <DropdownMenuItem onSelect={() => setStatus('ready')}>{t('markReady')}</DropdownMenuItem>}
                {sheet.status === 'ready' && <DropdownMenuItem onSelect={() => setStatus('draft')}>{t('backToDraft')}</DropdownMenuItem>}
                {open && <DropdownMenuItem onSelect={() => dismiss([sheet.id])}>{t('dismiss')}</DropdownMenuItem>}
                {sheet.status === 'promoted' && (
                  <>
                    <DropdownMenuItem onSelect={updatePerson}>{t('update.button')}</DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => (sheet.treeCluster?.kind === 'legacy' ? toast.error(t('takeOut.legacy')) : setDialog('takeOut'))}
                    >
                      {t('takeOut.button')}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>
      {open && sheet.blocked && !sheet.isProposal && (
        <p id="add-blocked" className="text-sm text-status-warning-text">{t(`add.${sheet.blocked}`)}</p>
      )}

      <AddToTreeDialog sheet={sheet} open={dialog === 'add'} onOpenChange={(o) => setDialog(o ? 'add' : null)} />
      {sheet.treeCluster?.kind === 'members'
        ? (
          <ClusterUnmergeDialog
            open={dialog === 'takeOut'}
            onOpenChange={(o) => setDialog(o ? 'takeOut' : null)}
            factsheetId={sheet.id}
            members={sheet.treeCluster.members}
            edgeCount={sheet.treeCluster.edgeCount}
            onConfirm={(reason) => takeOut(reason, 'unmerge-cluster')}
          />
        )
        : (
          <ReverseActionDialog
            open={dialog === 'takeOut'}
            onOpenChange={(o) => setDialog(o ? 'takeOut' : null)}
            title={t('takeOut.title')}
            description={t('takeOut.body')}
            actionLabel={t('takeOut.button')}
            destructive
            onConfirm={(reason) => takeOut(reason, 'unmerge')}
          />
        )}
      {dirty && (
        <RepromoteDirtyModal
          open
          factsheetId={sheet.id}
          diff={dirty.diff}
          diffHash={dirty.diffHash}
          onClose={() => setDirty(null)}
          onSuccess={() => { toast.success(tr('conflict.kept')); run(async () => {}); }}
          onRequestClusterUnmerge={() => setDialog('takeOut')}
        />
      )}
    </div>
  );
}
