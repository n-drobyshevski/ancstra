'use client';

import { createContext, type ReactNode } from 'react';
import type { Role } from '@ancstra/auth/types';

/**
 * The effective (lens-aware) role, resolved on the server and passed down as
 * a promise by the settings layout. The menus read it with `use()` inside
 * their own Suspense boundary, so permissioned items arrive with the streamed
 * HTML instead of popping in after hydration. A lens change calls
 * `router.refresh()`, which re-renders the layout with a fresh promise.
 */
export const SettingsRoleContext = createContext<Promise<Role | null> | null>(null);

export function SettingsRoleProvider({
  role,
  children,
}: {
  role: Promise<Role | null>;
  children: ReactNode;
}) {
  return <SettingsRoleContext value={role}>{children}</SettingsRoleContext>;
}
