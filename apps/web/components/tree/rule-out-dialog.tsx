'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { PersonListItem } from '@ancstra/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useUnconfirmedActions } from './use-unconfirmed-actions';

export interface RuleOutSubject {
  ids: string[];
  /** Shown when it is about one person. */
  name: string;
}

export const ruleOutSubject = (people: readonly PersonListItem[]): RuleOutSubject => ({
  ids: people.map((p) => p.id),
  name: people.length === 1 ? `${people[0]!.givenName} ${people[0]!.surname}`.trim() : '',
});

/** Asks why people are not ours, and marks them so. Closed while `subject` is null. */
export function RuleOutDialog({ subject, onClose }: { subject: RuleOutSubject | null; onClose: () => void }) {
  return (
    <Dialog open={subject !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>{subject && <RuleOutForm subject={subject} onClose={onClose} />}</DialogContent>
    </Dialog>
  );
}

function RuleOutForm({ subject, onClose }: { subject: RuleOutSubject; onClose: () => void }) {
  const t = useTranslations('tree.unconfirmed');
  const tMenu = useTranslations('tree.contextMenu');
  const id = useId();
  const { ruleOut } = useUnconfirmedActions();
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const count = subject.ids.length;

  const save = async () => {
    setSaving(true);
    if (await ruleOut(subject.ids, reason)) onClose();
    else setSaving(false);
  };

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        // The dialog can sit inside another form's React tree (person page).
        e.stopPropagation();
        void save();
      }}
    >
      <DialogHeader>
        <DialogTitle>{count === 1 ? t('notOurs.titleOne', { name: subject.name || tMenu('unnamed') }) : t('notOurs.title', { count })}</DialogTitle>
        <DialogDescription>{t('notOurs.description', { count })}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <label htmlFor={id} className="text-sm font-medium">{t('notOurs.reason')}</label>
        <Textarea
          id={id}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
          rows={3}
          placeholder={t('notOurs.reasonPlaceholder')}
          aria-describedby={`${id}-hint`}
        />
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">{t('notOurs.reasonHint')}</p>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" className="max-md:h-11" onClick={onClose}>{t('cancel')}</Button>
        <Button type="submit" className="max-md:h-11" disabled={saving}>{t(saving ? 'notOurs.saving' : 'notOurs.submit')}</Button>
      </DialogFooter>
    </form>
  );
}
