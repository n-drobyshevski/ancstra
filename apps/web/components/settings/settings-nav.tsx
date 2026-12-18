'use client';

import { Link, usePathname } from '@/i18n/navigation';
import { use, useContext } from 'react';
import { useTranslations } from 'next-intl';
import { useEffectiveMembership } from '@/lib/auth/use-has-permission';
import { useIsHydrated } from '@/hooks/use-is-hydrated';
import { cn } from '@/lib/utils';
import {
  getVisibleSettingsSections,
  type NavItem,
  type NavSection,
} from './settings-nav-sections';
import { SettingsRoleContext } from './settings-role';

export type { NavItem, NavSection };

/**
 * Visible nav sections for the active membership, lens-aware.
 *
 * Inside the settings layout the role comes from the server (see
 * `SettingsRoleProvider`), so the full menu renders in the streamed HTML.
 * `pending` renders the Suspense fallback: only the items every role sees.
 *
 * Elsewhere it falls back to `useEffectiveMembership`, gated by
 * `useIsHydrated` because `useSession()` differs between SSR and the first
 * client render until the SessionProvider hydrates.
 */
export function useVisibleSettingsSections({ pending = false }: { pending?: boolean } = {}): NavSection[] {
  const rolePromise = useContext(SettingsRoleContext);
  const isHydrated = useIsHydrated();
  const membership = useEffectiveMembership();
  if (pending) return getVisibleSettingsSections(null, false);
  if (rolePromise) return getVisibleSettingsSections(use(rolePromise), true);
  return getVisibleSettingsSections(membership?.role ?? null, isHydrated);
}

export function SettingsNav({ pending = false }: { pending?: boolean }) {
  const pathname = usePathname();
  const sections = useVisibleSettingsSections({ pending });
  const tSection = useTranslations('settings.nav.sectionTitles');
  const tItems = useTranslations('settings.nav.items');

  return (
    <nav className="hidden md:block w-[220px] shrink-0 border-r border-border pr-4 space-y-6">
      {sections.map((section) => (
        <div key={section.tier} className="space-y-1">
          <div className="px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {tSection(section.tier)}
          </div>
          {section.items.map((item) => {
            const isActive = pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  isActive
                    ? 'bg-accent text-accent-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <item.icon className="size-4 shrink-0" />
                {tItems(item.key)}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
