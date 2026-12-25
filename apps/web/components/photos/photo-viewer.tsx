'use client';

import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight, Trash2, UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { RoleGate } from '@/components/auth/role-gate';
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
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useHasPermission } from '@/lib/auth/use-has-permission';
import { MAX_CAPTION_LENGTH, photoUrl } from '@/lib/photos/constants';
import type { PersonPhoto } from '@/lib/photos/service';
import { usePersonPhotos } from './use-person-photos';

interface PersonPhotoViewerProps {
  personId: string;
  personName: string;
  /** The photo on show; null while the viewer is closed. */
  openId: string | null;
  onOpenIdChange: (id: string | null) => void;
}

interface OpenPhotoProps extends Pick<PersonPhotoViewerProps, 'personName' | 'onOpenIdChange'> {
  photos: PersonPhoto[];
  index: number;
  canEdit: boolean;
  saving: boolean;
  onSetPortrait: (photoId: string) => void;
  onSetCaption: (photoId: string, caption: string) => void;
  onDelete: (photoId: string) => void;
}

/** One photo at full size, with its caption and actions. Arrow keys move between photos. */
export function PersonPhotoViewer({ personId, personName, openId, onOpenIdChange }: PersonPhotoViewerProps) {
  const api = usePersonPhotos(personId);
  const canEdit = useHasPermission('media:upload');
  const index = api.photos.findIndex((p) => p.id === openId);
  return (
    <Dialog open={index >= 0} onOpenChange={(open) => { if (!open) onOpenIdChange(null); }}>
      {index >= 0 && (
        <OpenPhoto
          photos={api.photos}
          index={index}
          onOpenIdChange={onOpenIdChange}
          personName={personName}
          canEdit={canEdit}
          saving={api.saving}
          onSetPortrait={api.setPortrait}
          onSetCaption={api.setCaption}
          onDelete={api.deletePhoto}
        />
      )}
    </Dialog>
  );
}

/**
 * Mounted only while a photo is open. React Compiler reads `photo.id` during
 * render to memoize the handlers, so `photo` must exist whenever this renders.
 */
function OpenPhoto({
  photos, index, onOpenIdChange, personName, canEdit, saving, onSetPortrait, onSetCaption, onDelete,
}: OpenPhotoProps) {
  const t = useTranslations('persons.photos');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const photo = photos[index];

  const step = (by: number) => {
    const next = photos[index + by];
    if (next) onOpenIdChange(next.id);
  };

  function handleKeyDown(e: KeyboardEvent) {
    // The tree canvas listens on window, where Delete asks to delete the
    // selected person. That is never meant while looking at their photo.
    e.stopPropagation();
    if (e.target instanceof HTMLInputElement) return;
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === 'ArrowRight') step(1);
  }

  function handleDelete() {
    // Move on first: the open photo leaves the list as soon as it is deleted,
    // and the dialog would close and reopen on its neighbour.
    onOpenIdChange((photos[index + 1] ?? photos[index - 1])?.id ?? null);
    onDelete(photo.id);
  }

  return (
    <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-3xl" onKeyDown={handleKeyDown}>
      <div className="flex min-h-7 items-baseline gap-2 pr-10">
        <DialogTitle className="truncate leading-normal">{t('photoOf', { name: personName })}</DialogTitle>
        <DialogDescription className="shrink-0 tabular-nums">
          {t('position', { index: index + 1, total: photos.length })}
        </DialogDescription>
      </div>

      <div className="relative flex items-center justify-center overflow-hidden rounded-md bg-muted">
        {/* eslint-disable-next-line @next/next/no-img-element -- needs the session cookie, which the image optimizer doesn't send */}
        <img
          key={photo.id}
          src={photoUrl(photo.id, 'full')}
          alt={photo.caption ?? t('photoOf', { name: personName })}
          width={photo.width}
          height={photo.height}
          className="h-auto max-h-[65dvh] w-auto max-w-full object-contain"
        />
        {index > 0 && (
          <Button variant="secondary" size="icon" className="absolute left-2 size-10" onClick={() => step(-1)} aria-label={t('previous')}>
            <ChevronLeft aria-hidden />
          </Button>
        )}
        {index < photos.length - 1 && (
          <Button variant="secondary" size="icon" className="absolute right-2 size-10" onClick={() => step(1)} aria-label={t('next')}>
            <ChevronRight aria-hidden />
          </Button>
        )}
      </div>

      {canEdit
        ? <CaptionForm key={photo.id} caption={photo.caption ?? ''} saving={saving} onSave={(text) => onSetCaption(photo.id, text)} />
        : photo.caption && <p className="[overflow-wrap:anywhere]">{photo.caption}</p>}

      {canEdit && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {index === 0 ? (
            <p className="flex h-9 items-center gap-1.5 text-muted-foreground">
              <UserRound className="size-4" aria-hidden />
              {t('isPortrait')}
            </p>
          ) : (
            <Button variant="outline" className="h-9" disabled={saving} onClick={() => onSetPortrait(photo.id)}>
              <UserRound className="mr-1.5 size-4" aria-hidden />
              {t('usePortrait')}
            </Button>
          )}
          <RoleGate permission="media:delete">
            <Button
              variant="ghost"
              className="h-9 text-destructive hover:text-destructive"
              disabled={saving}
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 className="mr-1.5 size-4" aria-hidden />
              {t('delete')}
            </Button>
          </RoleGate>
        </div>
      )}

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('deleteBody')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t('delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DialogContent>
  );
}

function CaptionForm({ caption, saving, onSave }: { caption: string; saving: boolean; onSave: (text: string) => void }) {
  const t = useTranslations('persons.photos');
  const [draft, setDraft] = useState(caption);
  const changed = draft.trim() !== caption;

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (changed) onSave(draft.trim());
  }

  return (
    <form onSubmit={handleSubmit} className="flex gap-2">
      <Input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        maxLength={MAX_CAPTION_LENGTH}
        aria-label={t('caption')}
        placeholder={t('captionPlaceholder')}
        className="h-9"
      />
      {changed && <Button type="submit" className="h-9" disabled={saving}>{t('saveCaption')}</Button>}
    </form>
  );
}
