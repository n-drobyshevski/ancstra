'use client';

import { Suspense, useSyncExternalStore } from 'react';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { SidebarTrigger } from '@/components/ui/sidebar';
import { ModeToggle } from '@/components/mode-toggle';
import { Button } from '@/components/ui/button';
import { Search } from 'lucide-react';
import { useHeaderContent } from '@/lib/header-context';
import { FamilySwitcher } from '@/components/layout/family-switcher';
import { UserButton } from '@/components/auth/user-button';
import { LocaleSwitcher } from '@/components/sidebar/locale-switcher';
import { SIDEBAR_VARIANT } from '@/components/layout/mobile-nav';
import { Skeleton } from '@/components/ui/skeleton';
import { formatShortcut } from '@/lib/tree/format-shortcut';
import { routing } from '@/i18n/routing';
import { cn } from '@/lib/utils';

type SectionKey =
  | 'dashboard' | 'people' | 'tree' | 'research' | 'inbox' | 'factsheets' | 'threads'
  | 'importExport' | 'activity' | 'dataQuality' | 'settings';

/** Longest prefix first, so /research/factsheets beats /research. */
const SECTIONS: [string, SectionKey][] = [
  ['/research/factsheets', 'factsheets'],
  ['/research/threads', 'threads'],
  ['/analytics/quality', 'dataQuality'],
  ['/research', 'research'],
  ['/dashboard', 'dashboard'],
  ['/persons', 'people'],
  ['/tree', 'tree'],
  ['/inbox', 'inbox'],
  ['/data', 'importExport'],
  ['/import', 'importExport'],
  ['/export', 'importExport'],
  ['/activity', 'activity'],
  ['/settings', 'settings'],
];

export function sectionKeyFor(pathname: string): SectionKey | null {
  const parts = pathname.split('/').filter(Boolean);
  if ((routing.locales as readonly string[]).includes(parts[0] ?? '')) parts.shift();
  const path = '/' + parts.join('/');
  for (const [prefix, key] of SECTIONS) {
    if (path === prefix || path.startsWith(prefix + '/')) return key;
  }
  return null;
}

const noopSubscribe = () => () => {};

/** "⌘K" on Apple devices, "Ctrl K" elsewhere; empty until hydrated so SSR matches. */
function useSearchShortcut(): string {
  return useSyncExternalStore(noopSubscribe, () => formatShortcut('Mod K'), () => '');
}

function usePageTitle(title?: string): string | null {
  const tItems = useTranslations('navigation.items');
  const pathname = usePathname();
  const key = sectionKeyFor(pathname);
  return title ?? (key ? tItems(key) : null);
}

export function AppHeader({ title }: { title?: string }) {
  const { headerContent } = useHeaderContent();
  const t = useTranslations('navigation.header');
  const shortcut = useSearchShortcut();
  const pageTitle = usePageTitle(title);
  const trail = headerContent ?? (pageTitle
    ? <span className="truncate text-sm text-muted-foreground">{pageTitle}</span>
    : null);

  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
      <SidebarTrigger
        className={cn(
          '-ml-2 md:-ml-1',
          // tabbar-full variant replaces the hamburger drawer with a 5-tab
          // bottom bar on mobile — hide the trigger so users don't open an
          // empty drawer behind the tab bar.
          SIDEBAR_VARIANT === 'tabbar-full' && 'max-md:hidden',
        )}
      />

      {/* Where am I: family › page. The family is the switcher itself, so the
          thing you'd want to change sits exactly where you read it. */}
      <nav aria-label={t('breadcrumb')} className="flex min-w-0 flex-1 items-center gap-1">
        <Suspense fallback={<Skeleton className="h-7 w-36" />}>
          <FamilySwitcher />
        </Suspense>
        {trail && (
          <>
            <span aria-hidden className="select-none px-0.5 text-muted-foreground/50 max-sm:hidden">/</span>
            <div className="min-w-0 flex-1 max-sm:hidden">{trail}</div>
          </>
        )}
      </nav>

      <Button
        variant="outline"
        size="sm"
        // Below sm: search collapses to a square icon-only button so the
        // header items don't collide on phones.
        className="h-8 gap-2 text-muted-foreground max-sm:size-9 max-sm:gap-0 max-sm:p-0 sm:w-44 sm:justify-start"
        aria-label={t('search')}
        aria-keyshortcuts="Meta+K Control+K"
        onClick={() =>
          window.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'k', metaKey: true }),
          )
        }
      >
        <Search className="size-3.5" />
        <span className="hidden text-xs sm:inline">{t('search')}</span>
        {shortcut && (
          <kbd className="pointer-events-none ml-auto hidden rounded border bg-muted px-1 font-sans text-[10px] text-muted-foreground sm:inline">
            {shortcut}
          </kbd>
        )}
      </Button>

      {/* Language and theme are also in Settings → Appearance; on phones the
          header keeps only what's used every visit. */}
      <div className="flex items-center max-sm:hidden">
        <LocaleSwitcher variant="header" />
        <ModeToggle />
      </div>
      <UserButton />
    </header>
  );
}
