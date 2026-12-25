'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Avatar, AvatarBadge, AvatarFallback } from '@/components/ui/avatar';
import { PortraitOverInitials, usePortrait } from './person-portrait';
import { PersonPhotoViewer } from './photo-viewer';

interface PersonPictureProps {
  personId: string;
  personName: string;
  initials: string;
  sex: string;
}

/**
 * The picture at the top of the person page. It opens the photos. Initials
 * take the same place and size, so the name does not move when it loads.
 */
export function PersonPicture({ personId, personName, initials, sex }: PersonPictureProps) {
  const t = useTranslations('persons.photos');
  const portrait = usePortrait(personId);
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <Avatar className="size-16 rounded-md after:rounded-md md:size-18">
      <AvatarFallback className="rounded-md text-xl">{initials}</AvatarFallback>
      {portrait ? (
        <button
          type="button"
          onClick={() => setOpenId(portrait)}
          aria-label={t('photoOf', { name: personName })}
          className="absolute inset-0 z-10 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          <PortraitOverInitials personId={personId} />
        </button>
      ) : sex !== 'U' && (
        <AvatarBadge className="!size-3.5 text-[8px] font-bold">{sex === 'M' ? '♂' : '♀'}</AvatarBadge>
      )}
      <PersonPhotoViewer personId={personId} personName={personName} openId={openId} onOpenIdChange={setOpenId} />
    </Avatar>
  );
}
