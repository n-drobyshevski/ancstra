'use client';

import { PrefRow } from '@/components/ui/pref-row';
import { Languages } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { usePathname, useRouter } from 'next/navigation';
import { useTransition } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar';
import { routing, type Locale } from '@/i18n/routing';

export const LOCALE_LABELS: Record<Locale, string> = {
  en: 'English',
  ru: 'Русский',
};

const LOCALE_FLAGS: Record<Locale, string> = {
  en: '🇬🇧',
  ru: '🇷🇺',
};

const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

function writeLocaleCookie(locale: Locale): void {
  document.cookie = `NEXT_LOCALE=${locale}; path=/; max-age=${LOCALE_COOKIE_MAX_AGE}; samesite=lax`;
}

/**
 * Locale switcher. Strategy: client-side route swap — strip the current
 * locale prefix from the pathname and push the new prefix. Preserves the
 * in-route path so /persons/abc stays at /persons/abc but under /ru/.
 *
 * Sync NEXT_LOCALE cookie BEFORE navigation. Switching ru → en sends the
 * request to /foo (no prefix); next-intl middleware then runs
 * resolveLocaleFromPrefix which falls through to the cookie. A stale 'ru'
 * cookie causes a 307 redirect /foo → /ru/foo, trapping the user in the old
 * locale.
 */
export function useSwitchLocale(): { currentLocale: Locale; switchTo: (next: Locale) => void } {
  const currentLocale = useLocale() as Locale;
  const pathname = usePathname();
  const router = useRouter();
  const [, startTransition] = useTransition();

  function switchTo(next: Locale) {
    if (next === currentLocale) return;
    const stripRe = new RegExp(`^/(?:${routing.locales.join('|')})(?=/|$)`);
    const cleanPath = pathname.replace(stripRe, '') || '/';
    const targetPath =
      next === routing.defaultLocale
        ? cleanPath
        : `/${next}${cleanPath === '/' ? '' : cleanPath}`;

    writeLocaleCookie(next);

    startTransition(() => {
      router.replace(targetPath);
      router.refresh();
    });
  }

  return { currentLocale, switchTo };
}

/**
 * Language control for the sidebar footer (desktop dropdown) and the phone
 * More sheet (a settings row). The account menu in the header has its own
 * radio list built on `useSwitchLocale`.
 */
export function LocaleSwitcher() {
  const { currentLocale, switchTo } = useSwitchLocale();
  const t = useTranslations('common.localeSwitcher');

  const items = routing.locales.map((loc) => (
    <DropdownMenuItem
      key={loc}
      onSelect={() => switchTo(loc)}
      aria-checked={loc === currentLocale}
      role="menuitemradio"
      className="gap-2"
    >
      <span className="text-base leading-none" aria-hidden>
        {LOCALE_FLAGS[loc]}
      </span>
      <span className="flex-1">{LOCALE_LABELS[loc]}</span>
      {loc === currentLocale && (
        <span className="text-xs text-muted-foreground">✓</span>
      )}
    </DropdownMenuItem>
  ));

  return (
    <>
      {/* Desktop sidebar: dropdown menu */}
      <SidebarMenuItem className="hidden md:block">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="sm"
              tooltip={LOCALE_LABELS[currentLocale]}
              title={LOCALE_LABELS[currentLocale]}
              aria-label={LOCALE_LABELS[currentLocale]}
              aria-haspopup="menu"
            >
              <Languages />
              <span className="truncate font-medium">{currentLocale.toUpperCase()}</span>
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side="right"
            align="end"
            sideOffset={8}
            className="min-w-44"
          >
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              {LOCALE_LABELS[currentLocale]}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {items}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>

      {/* Phones (the More sheet): a plain settings row. */}
      <PrefRow<Locale>
        className="md:hidden"
        icon={Languages}
        label={t('label')}
        value={currentLocale}
        onChange={switchTo}
        options={routing.locales.map((loc) => ({ value: loc, label: LOCALE_LABELS[loc] }))}
      />
    </>
  );
}
