'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { UserPlus, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';

import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerDescription,
  DrawerFooter,
} from '@/components/ui/drawer';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

import type { RelationType } from '@/components/person-link-dialog';
import { personDetailCache } from '@/lib/tree/person-detail-cache';
import {
  linkParentChild,
  linkPartners,
  offerLoneChildren,
  type LoneChildren,
} from '@/lib/persons/link-relatives';
import { RoleGate } from '@/components/auth/role-gate';
import { markCreatedHere, ownWriteHeaders } from '@/lib/live/tab';
import { ParentSiblingsField, useParentSiblings } from '@/components/parent-siblings-field';

interface PersonCreateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The person this new person will be linked to */
  personId: string;
  personName: string;
  personSex: 'M' | 'F' | 'U';
  /** What relation the new person will be to the current person */
  relationType: RelationType;
  /** The family of `personId` that gets the new parent, when it is known. */
  familyId?: string;
  onCreated?: (newPersonId: string) => void;
  /** Optional toast action shown on success — e.g. "Switch to person" on the tree view. */
  successAction?: { label: string; onClick: (newPersonId: string) => void };
}

function getDefaultSex(relation: RelationType, personSex: 'M' | 'F' | 'U'): 'M' | 'F' | 'U' {
  if (relation === 'father') return 'M';
  if (relation === 'mother') return 'F';
  if (relation === 'spouse') {
    if (personSex === 'M') return 'F';
    if (personSex === 'F') return 'M';
  }
  return 'U';
}

export function PersonCreateDialog({
  open,
  onOpenChange,
  personId,
  personName,
  personSex,
  relationType,
  familyId,
  onCreated,
  successAction,
}: PersonCreateDialogProps) {
  const isMobile = useIsMobile();
  const t = useTranslations('persons.relatives');
  const router = useRouter();
  const tSex = useTranslations('persons.detail.record.sexValues');
  const givenNameRef = useRef<HTMLInputElement>(null);

  const [givenName, setGivenName] = useState('');
  const [surname, setSurname] = useState('');
  const [sex, setSex] = useState<'M' | 'F' | 'U'>(() => getDefaultSex(relationType, personSex));
  const [saving, setSaving] = useState(false);
  const isParent = relationType === 'father' || relationType === 'mother';
  const parentSiblings = useParentSiblings(open && isParent ? personId : null, familyId);
  const siblingIds = parentSiblings.checkedIds;
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  // Reset form when dialog opens/closes or relation changes
  useEffect(() => {
    if (open) {
      setGivenName('');
      setSurname('');
      setSex(getDefaultSex(relationType, personSex));
      // Focus the given name input after mount
      setTimeout(() => givenNameRef.current?.focus(), 100);
    }
  }, [open, relationType, personSex]);

  // Dirty if the user has typed anything we'd lose on dismiss. `sex` flips on
  // mount based on relation context, so we don't track it as dirty signal.
  const isDirty = givenName.trim().length > 0 || surname.trim().length > 0;

  // Wraps the consumer's onOpenChange. When the user tries to close (next
  // === false) and the form has unsaved input, intercept and surface a
  // confirmation dialog instead of immediately closing.
  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (!next && isDirty && !saving) {
        setConfirmDiscardOpen(true);
        return;
      }
      onOpenChange(next);
    },
    [isDirty, saving, onOpenChange],
  );

  const confirmDiscard = useCallback(() => {
    setConfirmDiscardOpen(false);
    onOpenChange(false);
  }, [onOpenChange]);

  const handleSubmit = useCallback(async () => {
    if (!givenName.trim() || !surname.trim()) {
      toast.error(t('namesRequired'));
      return;
    }

    setSaving(true);
    try {
      // 1. Create the person
      const createRes = await fetch('/api/persons', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...ownWriteHeaders() },
        body: JSON.stringify({
          givenName: givenName.trim(),
          surname: surname.trim(),
          sex,
          isLiving: true,
        }),
      });

      if (!createRes.ok) {
        const data = await createRes.json();
        toast.error(data.error || t('createFailed'));
        return;
      }

      const created = await createRes.json();
      markCreatedHere(created.id);

      // 2. Link the relationship
      let loneChildren: LoneChildren[] = [];
      const createdName = `${givenName.trim()} ${surname.trim()}`.trim();
      if (relationType === 'spouse') {
        const res = await linkPartners(personId, created.id);
        if (!res.ok) {
          toast.error(t('addedNotLinked'));
          return;
        }
        loneChildren = res.loneChildren;
      } else if (relationType === 'father' || relationType === 'mother' || relationType === 'child') {
        const res = relationType === 'child'
          ? await linkParentChild(personId, created.id)
          : await linkParentChild(created.id, personId, { siblingIds, familyId });
        if (!res.ok) {
          toast.error(res.tooManyParents ? t('addedTooManyParents') : t('addedNotLinked'));
          return;
        }
      } else if (relationType === 'sibling') {
        const res = await fetch(`/api/persons/${personId}/siblings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...ownWriteHeaders() },
          body: JSON.stringify({ siblingId: created.id }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          toast.error(data.error || t('addedNotLinked'));
          return;
        }
      }

      for (const id of [personId, ...siblingIds]) personDetailCache.invalidate(id);
      const newId = created.id;
      toast.success(
        t('added', { name: createdName, relation: relationType }),
        successAction
          ? { action: { label: successAction.label, onClick: () => successAction.onClick(newId) } }
          : undefined,
      );
      offerLoneChildren(
        loneChildren,
        (id) => (id === personId ? personName : createdName),
        {
          question: (v) => t('loneChildren', v),
          action: t('loneChildrenAction'),
          done: (v) => t('loneChildrenDone', v),
          failed: t('loneChildrenFailed'),
        },
        (childIds) => {
          for (const id of [personId, newId, ...childIds]) personDetailCache.invalidate(id);
          router.refresh();
        },
      );
      onOpenChange(false);
      onCreated?.(newId);
    } catch {
      toast.error(t('networkError'));
    } finally {
      setSaving(false);
    }
  }, [givenName, surname, sex, relationType, personId, personName, familyId, siblingIds, onOpenChange, onCreated, successAction, router, t]);

  const sexLocked = relationType === 'father' || relationType === 'mother';

  const form = (
    <div className="space-y-4 p-4 [&_input]:h-11 md:[&_input]:h-9">
      {/* Context banner */}
      <div className="rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-sm">
        {t.rich('context', {
          relation: relationType,
          name: personName,
          b: (chunks) => <strong>{chunks}</strong>,
        })}
      </div>

      {/* Name fields */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="create-givenName" className="text-xs">
            {t('givenName')} <span className="text-destructive" aria-hidden>*</span>
            <span className="sr-only">({t('required')})</span>
          </Label>
          <Input
            ref={givenNameRef}
            id="create-givenName"
            value={givenName}
            onChange={(e) => setGivenName(e.target.value)}
            placeholder={t('givenPlaceholder')}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                document.getElementById('create-surname')?.focus();
              }
            }}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="create-surname" className="text-xs">
            {t('surname')} <span className="text-destructive" aria-hidden>*</span>
            <span className="sr-only">({t('required')})</span>
          </Label>
          <Input
            id="create-surname"
            value={surname}
            onChange={(e) => setSurname(e.target.value)}
            placeholder={t('surnamePlaceholder')}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (parentSiblings.ready) handleSubmit();
              }
            }}
          />
        </div>
      </div>

      {/* Sex selector */}
      <div className="space-y-1.5">
        <Label className="text-xs">
          {t('sex')}
          {sexLocked && (
            <span className="ml-1 text-muted-foreground font-normal">
              ({t('sexLocked')})
            </span>
          )}
        </Label>
        <div
          role="radiogroup"
          aria-label={t('sex')}
          className="inline-flex w-full overflow-hidden rounded-lg border border-border"
        >
          {(['M', 'F', 'U'] as const).map((value) => {
            const sexLabel = tSex(value);
            const isActive = sex === value;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={isActive}
                disabled={sexLocked}
                onClick={() => setSex(value)}
                className={`h-11 flex-1 px-3 text-sm font-medium transition-colors md:h-8 ${
                  isActive
                    ? 'bg-primary text-primary-foreground'
                    : sexLocked
                      ? 'text-muted-foreground/50'
                      : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {sexLabel}
              </button>
            );
          })}
        </div>
      </div>

      <ParentSiblingsField {...parentSiblings} personName={personName} />
    </div>
  );

  const footer = (
    <div className="flex gap-2 justify-end">
      <Button
        variant="outline"
        size="sm"
        className="h-11 flex-1 md:h-8 md:flex-none"
        onClick={() => handleOpenChange(false)}
        disabled={saving}
      >
        {t('cancel')}
      </Button>
      <RoleGate permission="person:create">
        <Button
          size="sm"
          className="h-11 flex-1 md:h-8 md:flex-none"
          onClick={handleSubmit}
          disabled={saving || !parentSiblings.ready || !givenName.trim() || !surname.trim()}
        >
          {saving ? (
            <>
              <Loader2 className="mr-1.5 size-3.5 animate-spin" aria-hidden />
              {t('adding')}
            </>
          ) : (
            <>
              <UserPlus className="mr-1.5 size-3.5" aria-hidden />
              {t('add')}
            </>
          )}
        </Button>
      </RoleGate>
    </div>
  );

  const discardConfirmDialog = (
    <AlertDialog open={confirmDiscardOpen} onOpenChange={setConfirmDiscardOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('discardTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{t('discardBody')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('keepEditing')}</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              e.preventDefault();
              confirmDiscard();
            }}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {t('discard')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  if (isMobile) {
    return (
      <>
        <Drawer open={open} onOpenChange={handleOpenChange}>
          {/* Taller than the default 80% cap, with the form in its own scroll
              area and the buttons pinned below it: with the keyboard up the
              fields would otherwise run off the bottom with no way to reach
              them. */}
          <DrawerContent className="data-[vaul-drawer-direction=bottom]:max-h-[92dvh]">
            <DrawerHeader className="shrink-0 pb-2">
              <DrawerTitle>{t('newTitle', { relation: relationType })}</DrawerTitle>
              <DrawerDescription>{t('newDescription')}</DrawerDescription>
            </DrawerHeader>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{form}</div>
            <DrawerFooter className="shrink-0 border-t pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
              {footer}
            </DrawerFooter>
          </DrawerContent>
        </Drawer>
        {discardConfirmDialog}
      </>
    );
  }

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="sm:max-w-md" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{t('newTitle', { relation: relationType })}</DialogTitle>
            <DialogDescription>{t('newDescription')}</DialogDescription>
          </DialogHeader>
          {form}
          <DialogFooter>{footer}</DialogFooter>
        </DialogContent>
      </Dialog>
      {discardConfirmDialog}
    </>
  );
}
