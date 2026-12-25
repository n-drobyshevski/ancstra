'use client';

import { useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { ImagePlus, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useHasPermission } from '@/lib/auth/use-has-permission';
import { PHOTO_ACCEPT, photoUrl } from '@/lib/photos/constants';
import { cn } from '@/lib/utils';
import { PhotoViewer } from './photo-viewer';
import { usePersonPhotos } from './use-person-photos';

interface PersonPhotosProps {
  personId: string;
  personName: string;
}

/** Photos on the person page. */
export function PersonPhotosCard(props: PersonPhotosProps) {
  const t = useTranslations('persons.photos');
  return (
    <PersonPhotos
      {...props}
      showAdd
      gridClassName="grid-cols-3 sm:grid-cols-4"
      frame={(body, add) => (
        <Card className="gap-4 py-4 md:gap-6 md:py-6 lg:col-start-1">
          <CardHeader className="flex flex-row items-center justify-between px-4 md:px-6">
            <CardTitle className="text-base">{t('heading')}</CardTitle>
            {add}
          </CardHeader>
          <CardContent className="px-4 md:px-6">{body}</CardContent>
        </Card>
      )}
    />
  );
}

/** Photos in the tree's side panel and phone sheet. Like the other sections there, adding belongs to edit mode. */
export function PersonPhotosSection({ editMode, ...props }: PersonPhotosProps & { editMode: boolean }) {
  const t = useTranslations('persons.photos');
  return (
    <PersonPhotos
      {...props}
      showAdd={editMode}
      hideWhenEmpty={!editMode}
      gridClassName="grid-cols-4"
      frame={(body, add) => (
        <div className="border-b p-4">
          <div className="mb-2 flex min-h-6 items-center justify-between gap-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('heading')}</h3>
            {add}
          </div>
          {body}
        </div>
      )}
    />
  );
}

function PersonPhotos({
  personId, personName, showAdd, hideWhenEmpty = false, gridClassName, frame,
}: PersonPhotosProps & {
  showAdd: boolean;
  hideWhenEmpty?: boolean;
  gridClassName: string;
  frame: (body: ReactNode, add: ReactNode) => ReactNode;
}) {
  const t = useTranslations('persons.photos');
  const canUpload = useHasPermission('media:upload');
  const api = usePersonPhotos(personId);
  const { photos, uploading } = api;
  const [openId, setOpenId] = useState<string | null>(null);

  // Nothing to see and nothing to do here: leave the section out.
  if (photos.length === 0 && uploading === 0 && !api.isError && (!canUpload || hideWhenEmpty)) return null;

  const add = showAdd && canUpload ? <AddPhotosButton onAdd={api.addPhotos} /> : null;
  let body: ReactNode;
  if (api.isError) {
    body = (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        {t('loadFailed')}
        <Button variant="outline" size="sm" onClick={api.retry}>{t('retry')}</Button>
      </div>
    );
  } else if (api.isLoading) {
    body = <div className={cn('grid gap-2', gridClassName)}><Skeleton className="aspect-square rounded-md" /></div>;
  } else if (photos.length === 0 && uploading === 0) {
    body = (
      <div className="text-sm text-muted-foreground">
        <p>{t('emptyTitle')}</p>
        <p className="mt-0.5 text-xs">{t('emptyHint')}</p>
      </div>
    );
  } else {
    body = (
      <ul className={cn('grid gap-2', gridClassName)}>
        {photos.map((photo, i) => (
          <li key={photo.id}>
            <button
              type="button"
              onClick={() => setOpenId(photo.id)}
              aria-label={photo.caption
                ? t('openCaptioned', { caption: photo.caption })
                : t('open', { index: i + 1, total: photos.length })}
              className="block aspect-square w-full overflow-hidden rounded-md border bg-muted outline-none hover:border-foreground/40 focus-visible:ring-2 focus-visible:ring-ring"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- needs the session cookie, which the image optimizer doesn't send */}
              <img src={photoUrl(photo.id, 'thumb')} alt="" loading="lazy" className="size-full object-cover" />
            </button>
          </li>
        ))}
        {uploading > 0 && (
          <li className="flex aspect-square items-center justify-center rounded-md border border-dashed text-muted-foreground">
            <Loader2 className="size-5 animate-spin" aria-hidden />
            <span role="status" className="sr-only">{t('uploading', { count: uploading })}</span>
          </li>
        )}
      </ul>
    );
  }

  return (
    <>
      {frame(body, add)}
      <PhotoViewer
        photos={photos}
        openId={openId}
        onOpenIdChange={setOpenId}
        personName={personName}
        canEdit={canUpload}
        saving={api.saving}
        onSetPortrait={api.setPortrait}
        onSetCaption={api.setCaption}
        onDelete={api.deletePhoto}
      />
    </>
  );
}

function AddPhotosButton({ onAdd }: { onAdd: (files: File[]) => void }) {
  const t = useTranslations('persons.photos');
  const input = useRef<HTMLInputElement>(null);

  function handleChange(e: ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])];
    // Cleared so that choosing the same file again still fires a change.
    e.target.value = '';
    if (files.length > 0) onAdd(files);
  }

  return (
    <>
      <Button variant="ghost" size="sm" className="-mr-2 h-9" onClick={() => input.current?.click()}>
        <ImagePlus className="mr-1.5 size-3.5" aria-hidden />
        {t('add')}
      </Button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={PHOTO_ACCEPT}
        onChange={handleChange}
        aria-label={t('add')}
      />
    </>
  );
}
