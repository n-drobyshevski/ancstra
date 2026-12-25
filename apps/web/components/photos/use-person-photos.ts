'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { trpc } from '@/lib/trpc/client';
import { prepareUpload, PhotoTooLargeError } from '@/lib/photos/prepare-upload';

type UploadFailure = 'unreadable' | 'too_large' | 'failed';

async function uploadPhoto(personId: string, file: File): Promise<UploadFailure | null> {
  try {
    const form = new FormData();
    form.set('file', await prepareUpload(file), file.name);
    const res = await fetch(`/api/persons/${personId}/photos`, { method: 'POST', body: form });
    if (res.ok) return null;
    const { code } = (await res.json().catch(() => ({}))) as { code?: string };
    return code === 'unreadable' || code === 'too_large' ? code : 'failed';
  } catch (err) {
    return err instanceof PhotoTooLargeError ? 'too_large' : 'failed';
  }
}

/** A person's photos and what can be done with them. The first photo is their picture. */
export function usePersonPhotos(personId: string) {
  const t = useTranslations('persons.photos');
  const utils = trpc.useUtils();
  const query = trpc.photos.list.useQuery({ personId });
  const [uploading, setUploading] = useState(0);

  const refresh = () => utils.photos.list.invalidate({ personId });
  const onError = () => toast.error(t('saveFailed'));
  const portrait = trpc.photos.setPortrait.useMutation({ onSuccess: refresh, onError });
  const caption = trpc.photos.setCaption.useMutation({ onSuccess: refresh, onError });
  const remove = trpc.photos.delete.useMutation({ onSuccess: refresh, onError });

  async function addPhotos(files: File[]) {
    setUploading((n) => n + files.length);
    // One at a time: shrinking several phone photos at once can run a phone out of memory.
    for (const file of files) {
      const failure = await uploadPhoto(personId, file);
      setUploading((n) => n - 1);
      if (failure) toast.error(t(`uploadErrors.${failure}`, { file: file.name }));
      else await refresh();
    }
  }

  return {
    photos: query.data ?? [],
    isLoading: query.isPending,
    isError: query.isError,
    retry: () => void query.refetch(),
    uploading,
    addPhotos,
    setPortrait: (photoId: string) => portrait.mutate({ personId, photoId }),
    setCaption: (photoId: string, text: string) => caption.mutate({ photoId, caption: text }),
    deletePhoto: (photoId: string) => remove.mutate({ photoId }),
    saving: portrait.isPending || caption.isPending || remove.isPending,
  };
}

/** The photo that stands for a person, or null. Shares its request with the photo list. */
export function usePortrait(personId: string) {
  return trpc.photos.list.useQuery({ personId }, { select: (photos) => photos[0] ?? null }).data ?? null;
}
