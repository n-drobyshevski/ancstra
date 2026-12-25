'use client';

import { createContext, use, type ReactNode } from 'react';
import { photoUrl } from '@/lib/photos/constants';
import { trpc } from '@/lib/trpc/client';
import { cn } from '@/lib/utils';

type Portraits = Readonly<Record<string, string>>;
export const NO_PORTRAITS: Portraits = {};

/** Person id to the photo that stands for them. One request serves every list and the whole tree. */
export const PortraitsContext = createContext<Portraits>(NO_PORTRAITS);

export function PortraitsProvider({ children }: { children: ReactNode }) {
  const { data } = trpc.photos.portraits.useQuery();
  return <PortraitsContext value={data ?? NO_PORTRAITS}>{children}</PortraitsContext>;
}

/** The id of the photo that stands for a person, or null. */
export function usePortrait(personId: string): string | null {
  return use(PortraitsContext)[personId] ?? null;
}

/**
 * The person's picture, or nothing. It always stands next to their name, so it
 * has no text of its own.
 */
export function PersonPortrait({ personId, className }: { personId: string; className?: string }) {
  const photoId = usePortrait(personId);
  if (!photoId) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- needs the session cookie, which the image optimizer doesn't send
    <img
      key={photoId}
      src={photoUrl(photoId, 'thumb')}
      alt=""
      loading="lazy"
      decoding="async"
      // Dragging a tree card by its photo must move the card, not the image.
      draggable={false}
      // Deleted by someone else, say: show the initials or nothing, not a broken-image icon.
      onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }}
      className={cn('shrink-0 rounded-md bg-muted object-cover', className)}
    />
  );
}

/** The picture laid over a person's initials, in the shape of the `relative` element around them. */
export function PortraitOverInitials({ personId }: { personId: string }) {
  return <PersonPortrait personId={personId} className="absolute inset-0 size-full rounded-[inherit]" />;
}
