'use client';

import { Suspense, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { SidebarTrigger } from '@/components/ui/sidebar';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Search } from 'lucide-react';
import { useHeaderLeaf } from '@/lib/header-context';
import { FamilySwitcher, FamilySwitcherSkeleton } from '@/components/layout/family-switcher';
import { UserButton } from '@/components/auth/user-button';
import { formatShortcut } from '@/lib/tree/format-shortcut';
import { routing } from '@/i18n/routing';
import { cn } from '@/lib/utils';

type SectionKey =
  | 'dashboard' | 'people' | 'tree' | 'map' | 'recordSearch' | 'inbox' | 'records' | 'factsheets' | 'threads'
  | 'importExport' | 'activity' | 'dataQuality' | 'settings';

/** Longest prefix first, so /research/factsheets beats /research. */
const SECTIONS: [string, SectionKey][] = [
  ['/research/factsheets', 'factsheets'],
  ['/research/threads', 'threads'],
  ['/analytics/quality', 'dataQuality'],
  ['/research/records', 'records'],
  ['/research', 'recordSearch'],
  ['/dashboard', 'dashboard'],
  ['/persons', 'people'],
  ['/tree', 'tree'],
  ['/map', 'map'],
  ['/inbox', 'inbox'],
  ['/data', 'importExport'],
  ['/import', 'importExport'],
  ['/export', 'importExport'],
  ['/activity', 'activity'],
  ['/settings', 'settings'],
];

export interface Section {
  key: SectionKey;
  /** The section's own page, with the locale prefix kept. */
  href: string;
  /** True on the section's own page, false on a page inside it. */
  isRoot: boolean;
}

export function sectionFor(pathname: string): Section | null {
  const parts = pathname.split('/').filter(Boolean);
  const locale = (routing.locales as readonly string[]).includes(parts[0] ?? '') ? parts.shift() : null;
  const path = '/' + parts.join('/');
  for (const [prefix, key] of SECTIONS) {
    if (path === prefix || path.startsWith(prefix + '/')) {
      return { key, href: (locale ? `/${locale}` : '') + prefix, isRoot: path === prefix };
    }
  }
  return null;
}

export function sectionKeyFor(pathname: string): SectionKey | null {
  return sectionFor(pathname)?.key ?? null;
}

const noopSubscribe = () => () => {};

/** "⌘K" on Apple devices, "Ctrl K" elsewhere; empty until hydrated so SSR matches. */
function useSearchShortcut(): string {
  return useSyncExternalStore(noopSubscribe, () => formatShortcut('Mod K'), () => '');
}

const SEPARATOR = (
  <li aria-hidden className="select-none px-0.5 text-muted-foreground/60 max-sm:hidden">/</li>
);

export function AppHeader({ title }: { title?: string }) {
  const t = useTranslations('navigation.header');
  const tItems = useTranslations('navigation.items');
  const shortcut = useSearchShortcut();
  const pathname = usePathname();
  const section = sectionFor(pathname);
  const leaf = useHeaderLeaf();
  const sectionLabel = title ?? (section ? tItems(section.key) : null);
  // The section is the current page only on its own page; inside it (a
  // person, a record) it links back up and the object's name is current.
  const sectionIsCurrent = !!section?.isRoot || (!section && !!sectionLabel);
  const sidebarShortcut = useSyncExternalStore(noopSubscribe, () => formatShortcut('Mod B'), () => '');

  return (
    <header
      className={cn(
        'flex h-14 shrink-0 items-center gap-2 border-b bg-background px-4 max-sm:gap-1 max-sm:px-2',
        // Desktop keeps the header in view: search, the family and the
        // account are used from anywhere on long pages. Phones scroll it
        // away to give the content the height. Sits under the lens banner.
        'md:sticky md:top-(--lens-banner-h) md:z-40',
      )}
    >
      {/* Phones have no hamburger: "More" in the bottom bar opens the rest
          of the navigation, so a second way in at the top only duplicated it. */}
      <Tooltip>
        <TooltipTrigger asChild>
          <SidebarTrigger className="-ml-1 max-md:hidden" aria-label={t('toggleSidebar')} />
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {t('toggleSidebar')}
          {sidebarShortcut && <kbd className="ml-2 font-sans opacity-70">{sidebarShortcut}</kbd>}
        </TooltipContent>
      </Tooltip>

      {/* Where am I: family / section / open object. The family is the
          switcher itself, so the thing you'd want to change sits exactly
          where you read it. */}
      <nav aria-label={t('breadcrumb')} className="min-w-0 flex-1">
        <ol className="flex min-w-0 items-center gap-1 text-sm">
          <li className="shrink-0">
            <Suspense fallback={<FamilySwitcherSkeleton />}>
              <FamilySwitcher />
            </Suspense>
          </li>
          {sectionLabel && (
            <>
              {SEPARATOR}
              {/* On phones the family shrinks to its mark and the section
                  becomes the header's title. */}
              <li
                className={cn(
                  'min-w-0 truncate max-sm:text-base max-sm:font-semibold max-sm:text-foreground',
                  leaf ? 'shrink-[2]' : 'flex-1',
                )}
                aria-current={sectionIsCurrent && !leaf ? 'page' : undefined}
              >
                {sectionIsCurrent || !section ? (
                  <span className="font-medium text-foreground">{sectionLabel}</span>
                ) : (
                  <Link
                    href={section.href}
                    className="rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:text-foreground"
                  >
                    {sectionLabel}
                  </Link>
                )}
              </li>
            </>
          )}
          {leaf && (
            <>
              {SEPARATOR}
              {/* Phones show the section only; the page itself has a back link. */}
              <li aria-current="page" className="min-w-0 flex-1 truncate font-medium text-foreground max-sm:hidden" title={leaf}>
                {leaf}
              </li>
            </>
          )}
        </ol>
      </nav>

      <Button
        variant="outline"
        size="sm"
        // Below sm: search collapses to a square icon-only button so the
        // header items don't collide on phones.
        className="h-8 gap-2 text-muted-foreground max-sm:size-11 max-sm:gap-0 max-sm:rounded-full max-sm:border-0 max-sm:p-0 max-sm:shadow-none sm:w-44 sm:justify-start lg:w-64"
        aria-label={t('search')}
        aria-keyshortcuts="Meta+K Control+K"
        onClick={() =>
          window.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'k', metaKey: true }),
          )
        }
      >
        <Search className="size-3.5 max-sm:size-5" />
        <span className="hidden text-xs sm:inline">{t('search')}</span>
        {shortcut && (
          <kbd className="pointer-events-none ml-auto hidden rounded border bg-muted px-1 font-sans text-[10px] text-muted-foreground sm:inline">
            {shortcut}
          </kbd>
        )}
      </Button>

      {/* Language and theme live in the account menu (and in Settings →
          Appearance): they change once, not every visit. */}
      <UserButton />
    </header>
  );
}
