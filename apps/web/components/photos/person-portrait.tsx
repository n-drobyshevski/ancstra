'use client';

import { useTranslations } from 'next-intl';
import { AvatarImage } from '@/components/ui/avatar';
import { photoUrl } from '@/lib/photos/constants';
import { cn } from '@/lib/utils';
import { usePortrait } from './use-person-photos';

/** The person's picture inside an <Avatar>; the fallback shows when there is none. */
export function PortraitAvatarImage({ personId, name }: { personId: string; name: string }) {
  const t = useTranslations('persons.photos');
  const portrait = usePortrait(personId);
  if (!portrait) return null;
  return <AvatarImage src={photoUrl(portrait.id, 'thumb')} alt={t('photoOf', { name })} />;
}

/** The person's picture on its own, or nothing. */
export function PersonPortrait({ personId, name, className }: { personId: string; name: string; className?: string }) {
  const t = useTranslations('persons.photos');
  const portrait = usePortrait(personId);
  if (!portrait) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- needs the session cookie, which the image optimizer doesn't send
    <img
      src={photoUrl(portrait.id, 'thumb')}
      alt={t('photoOf', { name })}
      className={cn('shrink-0 rounded-md bg-muted object-cover', className)}
    />
  );
}
