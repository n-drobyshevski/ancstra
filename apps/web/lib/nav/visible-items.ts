'use client';

import type { Permission, Role } from '@ancstra/auth/types';
import { hasPermission } from '@ancstra/auth/permissions';
import { useEffectiveMembership } from '@/lib/auth/use-has-permission';
import { useIsHydrated } from '@/hooks/use-is-hydrated';
import { useServerNavState } from './server-nav-state';

/**
 * Permission-aware nav-item filter shared between the sidebar and the
 * mobile bottom dock. The hook is generic so callers can attach whatever
 * extra fields they want (icon, label, badge, etc.) without re-typing.
 *
 * Gated by `useIsHydrated` because `useEffectiveMembership` ultimately reads
 * `useSession()`, which returns different data on the SSR pass vs the first
 * client render. Until hydration completes, and until the session has
 * loaded, the role comes from `ServerNavStateProvider` (the role the server
 * resolved for this request), so server HTML and first client render match
 * and permissioned items don't pop in later. Without a provider, only
 * universally-visible items show until the session loads.
 *
 * Server-side enforcement (tRPC `protectedProcedure`, RSC
 * `requirePagePermission`) is the source of truth; this filter is
 * affordance-hiding only.
 */
export interface PermissionGated {
  permission?: Permission | Permission[];
}

/** The viewer's role for nav affordances: the client session once it has
 *  loaded, the server-resolved role before that (see above). */
export function useNavRole(): Role | null {
  const isHydrated = useIsHydrated();
  const membership = useEffectiveMembership();
  const server = useServerNavState();
  return isHydrated && membership ? membership.role : (server?.role ?? null);
}

export function useVisibleNavItems<T extends PermissionGated>(items: T[]): T[] {
  const role = useNavRole();
  return items.filter((item) => {
    if (!item.permission) return true;
    if (!role) return false;
    const required = Array.isArray(item.permission)
      ? item.permission
      : [item.permission];
    return required.some((p) => hasPermission(role, p));
  });
}
