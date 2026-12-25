import { createNavigation } from 'next-intl/navigation';
import { routing } from './routing';

/**
 * Locale-aware wrappers around Next.js navigation. A plain `next/link` to
 * `/settings/profile` makes a Russian user's click go through a 307 to
 * `/ru/settings/profile`; this `Link` renders the prefixed href directly.
 * `usePathname` returns the path without the locale prefix.
 */
export const { Link, redirect, usePathname, useRouter, getPathname } = createNavigation(routing);
