'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Plus } from 'lucide-react';
import { hasPermission } from '@ancstra/auth/permissions';
import { useNavRole } from '@/lib/nav/visible-items';
import type { Permission } from '@ancstra/auth/types';
import { hidesMobileNav } from '@/components/layout/mobile-nav';

/**
 * Routes where the FAB should render. Order matters: more specific prefixes
 * come first. Each route maps to a single primary action — no menus yet.
 *
 * When we eventually need per-route menus (Add person / Add event / Add note
 * on /tree, Invite on /settings/members), branch in `resolveAction` and
 * return a {kind: 'menu', items: [...]} variant.
 */
type FabAction = {
  href: string;
  /** Required permission for the action; FAB renders only if granted. */
  permission: Permission;
  /** i18n key under `navigation.fab.actions.*` for the aria-label. */
  labelKey: 'addPerson';
};

function resolveAction(pathname: string): FabAction | null {
  // Strip locale prefix (e.g. `/ru/persons/...` → `/persons/...`). Keep this
  // in sync with `apps/web/i18n/routing.ts#locales`.
  const path = pathname.replace(/^\/(en|ru)(?=\/|$)/, '') || '/';

  // Focused-task forms own the bottom of the screen with their action bar;
  // an "Add person" button on the add-person page would sit on top of it.
  if (hidesMobileNav(pathname)) return null;

  if (
    path === '/dashboard' ||
    path.startsWith('/dashboard/') ||
    path === '/persons' ||
    path.startsWith('/persons/') ||
    path === '/tree' ||
    path.startsWith('/tree/')
  ) {
    return { href: '/persons/new', permission: 'person:create', labelKey: 'addPerson' };
  }
  return null;
}

export function ContextualFab() {
  const pathname = usePathname();
  const t = useTranslations('navigation.fab');
  const action = resolveAction(pathname);
  // Same role source as the bottom dock: the server's answer until the
  // client session loads, so the button is in the first paint instead of
  // appearing over the page a moment later.
  const role = useNavRole();
  if (!action || !role || !hasPermission(role, action.permission)) return null;

  return (
    <Link
      href={action.href}
      // bottom-20 (5 rem) clears the 3.5 rem mobile bottom dock plus a 1.5 rem
      // breathing gap. mb-safe stacks above the home-indicator inset.
      className="fixed bottom-20 right-4 z-30 mb-safe flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform hover:scale-105 active:scale-95 md:hidden"
      aria-label={t(`actions.${action.labelKey}`)}
    >
      <Plus className="size-6" />
    </Link>
  );
}
