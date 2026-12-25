'use client';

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

const fullName = (p: PersonListItem) => `${p.givenName} ${p.surname}`.trim() || '(unnamed)';

/** Shown when a parent is dragged onto someone who has siblings. */
export function ParentSiblingsDialog({ parent, child, familyId, onClose, onConfirm }: ParentSiblingsDialogProps) {
  const parentSiblings = useParentSiblings(child.id, familyId);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Add parent</DialogTitle>
          <DialogDescription>
            {fullName(parent)} becomes a parent of {fullName(child)}.
          </DialogDescription>
        </DialogHeader>
        <ParentSiblingsField {...parentSiblings} personName={fullName(child)} />
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" disabled={!parentSiblings.ready} onClick={() => onConfirm(parentSiblings.checkedIds)}>
            Add parent
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
