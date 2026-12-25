'use client';

import { useTranslations } from 'next-intl';
import type { PersonListItem } from '@ancstra/shared';

import { ParentSiblingsField, useParentSiblings } from '@/components/parent-siblings-field';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface ParentSiblingsDialogProps {
  parent: PersonListItem;
  child: PersonListItem;
  familyId: string;
  onClose: () => void;
  onConfirm: (siblingIds: string[]) => void;
}

/** Shown when a parent is dragged onto someone who has siblings. */
export function ParentSiblingsDialog({ parent, child, familyId, onClose, onConfirm }: ParentSiblingsDialogProps) {
  const t = useTranslations('persons.relatives');
  const parentSiblings = useParentSiblings(child.id, familyId);
  const name = (p: PersonListItem) => `${p.givenName} ${p.surname}`.trim() || t('sameParent.unnamed');
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t('sameParent.dragTitle')}</DialogTitle>
          <DialogDescription>{t('sameParent.dragBody', { parent: name(parent), child: name(child) })}</DialogDescription>
        </DialogHeader>
        <ParentSiblingsField {...parentSiblings} personName={name(child)} />
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>{t('cancel')}</Button>
          <Button size="sm" disabled={!parentSiblings.ready} onClick={() => onConfirm(parentSiblings.checkedIds)}>
            {t('link')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
