'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { Role } from '@ancstra/auth/types';

/**
 * What the server already knows about the viewer when it renders the
 * navigation: their effective role (lens applied) and whether the research
 * preview is on.
 *
 * Client-side, the same facts arrive later: the role from `useSession()`,
 * which fetches /api/auth/session after hydration, and the preview flag from
 * a tRPC query. Until then, nav filters used to hide every permissioned item,
 * so the mobile dock rendered without "Tree" and the remaining buttons
 * shifted when it appeared. Seeding the filters with the server's answer
 * makes the server HTML, the first client render and the settled state show
 * the same items.
 *
 * Provided around the sidebar and the mobile nav by their server wrappers in
 * the (auth) layout. Outside a provider the value is undefined and callers
 * keep their old "unknown until loaded" behaviour.
 */
export interface ServerNavState {
  role: Role | null;
  researchOn: boolean;
}

const ServerNavStateContext = createContext<ServerNavState | undefined>(undefined);

export function ServerNavStateProvider({
  value,
  children,
}: {
  value: ServerNavState;
  children: ReactNode;
}) {
  return <ServerNavStateContext.Provider value={value}>{children}</ServerNavStateContext.Provider>;
}

export function useServerNavState(): ServerNavState | undefined {
  return useContext(ServerNavStateContext);
}
