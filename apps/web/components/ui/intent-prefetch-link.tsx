'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ComponentProps, FocusEvent, MouseEvent, PointerEvent } from 'react';

type IntentPrefetchLinkProps = Omit<ComponentProps<typeof Link>, 'href' | 'prefetch'> & {
  href: string;
};

/**
 * A Link for long lists: it prefetches when the user shows intent (finger
 * down, mouse over, keyboard focus) instead of when it scrolls into view.
 * A page of 20 people otherwise starts 20 route prefetches on load, which a
 * phone pays for on a slow connection although it will open one at most.
 * Next.js's prefetching guide recommends this for large lists of links.
 */
export function IntentPrefetchLink({
  href,
  onPointerDown,
  onMouseEnter,
  onFocus,
  ...props
}: IntentPrefetchLinkProps) {
  const router = useRouter();
  const prefetch = () => router.prefetch(href);
  return (
    <Link
      href={href}
      prefetch={false}
      onPointerDown={(e: PointerEvent<HTMLAnchorElement>) => {
        prefetch();
        onPointerDown?.(e);
      }}
      onMouseEnter={(e: MouseEvent<HTMLAnchorElement>) => {
        prefetch();
        onMouseEnter?.(e);
      }}
      onFocus={(e: FocusEvent<HTMLAnchorElement>) => {
        prefetch();
        onFocus?.(e);
      }}
      {...props}
    />
  );
}
