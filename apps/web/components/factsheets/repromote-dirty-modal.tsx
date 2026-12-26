'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { PatchDiff } from '@ancstra/research';
import { ActionError, send } from '@/components/research/shared/use-action';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { PatchDiffView } from './patch-diff-view';

export interface RepromoteDirtyModalProps {
  open: boolean;
  factsheetId: string;
  diff: PatchDiff;
  diffHash: string;
  onClose: () => void;
  onSuccess: (mode: 'force-repromoted' | 'detached', payload: unknown) => void;
  /** The person was added with others and can only be taken out with them. */
  onRequestClusterUnmerge?: () => void;
}

/** Shown when a person was edited by hand after their factsheet created them: keep the edits or replace them. */
export function RepromoteDirtyModal({
  open, factsheetId, diff: firstDiff, diffHash: firstHash, onClose, onSuccess, onRequestClusterUnmerge,
}: RepromoteDirtyModalProps) {
  const t = useTranslations('factsheet');
  const reasonId = useId();
  const [reason, setReason] = useState('');
  const [current, setCurrent] = useState({ diff: firstDiff, diffHash: firstHash });
  const [problem, setProblem] = useState<'stale' | 'cluster' | 'failed' | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = reason.trim().length > 0 && !busy;

  const submit = async (mode: 'force-repromoted' | 'detached') => {
    setBusy(true);
    setProblem(null);
    const url = `/api/research/factsheets/${factsheetId}`;
    try {
      const payload = mode === 'detached'
        ? await send(`${url}/detach`, { reason: reason.trim() })
        : await send(`${url}/repromote-force`, { reason: reason.trim(), diffHash: current.diffHash });
      onSuccess(mode, payload);
      onClose();
    } catch (err) {
      const code = err instanceof ActionError ? err.code : null;
      if (code === 'StaleDiff') {
        const { currentDiff, currentDiffHash } = (err as ActionError).data as { currentDiff: PatchDiff; currentDiffHash: string };
        setCurrent({ diff: currentDiff, diffHash: currentDiffHash });
        setProblem('stale');
      } else {
        setProblem(code === 'ClusterDetachNotSupported' ? 'cluster' : 'failed');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('dirty.title')}</DialogTitle>
          <DialogDescription>{t('dirty.body')}</DialogDescription>
        </DialogHeader>

        <PatchDiffView diff={current.diff} />

        <div className="grid gap-1.5">
          <label htmlFor={reasonId} className="text-sm font-medium">{t('dirty.reason')}</label>
          <Textarea id={reasonId} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} />
        </div>

        {problem && (
          <p role="alert" className="text-sm text-status-warning-text">
            {problem === 'stale' && t('dirty.stale')}
            {problem === 'failed' && t('dirty.failed')}
            {problem === 'cluster' && t('errors.clusterDetachNotSupported')}
            {problem === 'cluster' && onRequestClusterUnmerge && (
              <>
                {' '}
                <button type="button" className="font-medium underline underline-offset-4" onClick={() => { onClose(); onRequestClusterUnmerge(); }}>
                  {t('actions.unmergeCluster')}
                </button>
              </>
            )}
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => submit('detached')} disabled={!ready}>{t('dirty.keep')}</Button>
          <Button variant="destructive" onClick={() => submit('force-repromoted')} disabled={!ready}>{t('dirty.replace')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
