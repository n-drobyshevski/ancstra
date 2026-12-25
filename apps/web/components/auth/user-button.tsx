'use client';

import Link from 'next/link';
import { useSession, signOut } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { useTheme } from 'next-themes';
import { Languages, LogOut, Settings, ShieldCheck, SunMoon } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { LOCALE_LABELS, useSwitchLocale } from '@/components/sidebar/locale-switcher';
import { routing, type Locale } from '@/i18n/routing';
import { useSidebar } from '@/components/ui/sidebar';
import { PlatformAdminOnly } from '@/components/auth/platform-admin-only';
import { useIsHydrated } from '@/hooks/use-is-hydrated';

function getInitials(
  name?: string | null,
  email?: string | null,
): string {
  if (name) {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length > 0) {
      const first = parts[0]?.[0] ?? '';
      const second = parts[1]?.[0] ?? '';
      const combined = `${first}${second}`.toUpperCase();
      if (combined) return combined;
    }
  }
  const local = email?.split('@')[0]?.trim();
  if (local && local[0]) return local[0].toUpperCase();
  return '?';
}

type ThemeChoice = 'light' | 'dark' | 'system';

/**
 * Theme and language, each a submenu whose trigger shows the current
 * choice. They used to be two buttons in the header; they change rarely,
 * so they live with the account instead.
 */
function AppearanceItems() {
  const { theme, setTheme } = useTheme();
  const { currentLocale, switchTo } = useSwitchLocale();
  const tTheme = useTranslations('common.theme');
  const tLocale = useTranslations('common.localeSwitcher');
  const current = ((theme as ThemeChoice | undefined) ?? 'system');
  const choices: ThemeChoice[] = ['light', 'dark', 'system'];

  return (
    <>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <SunMoon />
          <span className="flex-1">{tTheme('label')}</span>
          <span className="text-xs text-muted-foreground">{tTheme(current)}</span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="min-w-36">
          <DropdownMenuRadioGroup value={current} onValueChange={(v) => setTheme(v)}>
            {choices.map((c) => (
              <DropdownMenuRadioItem key={c} value={c}>
                {tTheme(c)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Languages />
          <span className="flex-1">{tLocale('label')}</span>
          <span className="text-xs text-muted-foreground">{LOCALE_LABELS[currentLocale]}</span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="min-w-36">
          <DropdownMenuRadioGroup value={currentLocale} onValueChange={(v) => switchTo(v as Locale)}>
            {routing.locales.map((loc) => (
              <DropdownMenuRadioItem key={loc} value={loc} lang={loc}>
                {LOCALE_LABELS[loc]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  );
}

/**
 * Header avatar trigger + dropdown for account actions.
 *
 * Renders an empty Avatar shell during SSR and the first client render so the
 * header doesn't shift when `useSession()` resolves. After hydration we either
 * mount the full dropdown or — defensively, since the `(auth)` layout
 * already enforces auth — return null when no session is present.
 */
export function UserButton() {
  const isHydrated = useIsHydrated();
  const { data: session, status } = useSession();
  const { setOpenMobile } = useSidebar();
  const tItems = useTranslations('navigation.items');
  const tUserMenu = useTranslations('navigation.userMenu');

  if (!isHydrated || status === 'loading') {
    return (
      // Same padding as the loaded trigger, so the header doesn't shift when it arrives.
      <div className="rounded-full p-1 max-sm:p-1.5" aria-hidden>
        <Avatar size="default">
          <AvatarFallback />
        </Avatar>
      </div>
    );
  }

  if (!session?.user) return null;

  const user = session.user;
  const name = user.name?.trim() || user.email?.split('@')[0] || '';
  const email = user.email ?? '';
  const initials = getInitials(user.name, user.email);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={tUserMenu('label', { name: name || email })}
          className="rounded-full p-1 max-sm:p-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <Avatar size="default">
            {user.image ? <AvatarImage src={user.image} alt="" /> : null}
            <AvatarFallback>{initials}</AvatarFallback>
          </Avatar>
          <span className="sr-only">{name || email}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="min-w-56">
        <DropdownMenuLabel className="flex flex-col gap-0.5">
          {name ? (
            <span className="truncate text-sm font-medium">{name}</span>
          ) : null}
          {email ? (
            <span
              className="truncate text-xs font-normal text-muted-foreground"
              title={email}
            >
              {email}
            </span>
          ) : null}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/settings" onClick={() => setOpenMobile(false)}>
            <Settings />
            <span>{tItems('settings')}</span>
          </Link>
        </DropdownMenuItem>
        <PlatformAdminOnly>
          <DropdownMenuItem asChild>
            <Link href="/admin" onClick={() => setOpenMobile(false)}>
              <ShieldCheck />
              <span>{tItems('platform')}</span>
            </Link>
          </DropdownMenuItem>
        </PlatformAdminOnly>
        <DropdownMenuSeparator />
        <AppearanceItems />
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => signOut({ callbackUrl: '/login' })}
          className="text-destructive focus:text-destructive focus:bg-destructive/10"
        >
          <LogOut />
          <span>{tItems('signOut')}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
