import { cache } from 'react';
import { getAuthContext } from '@/lib/auth/context';
import { isResearchPreviewOn } from '@/lib/research/preview';
import type { ServerNavState } from './server-nav-state';

/**
 * The viewer's effective role and research-preview flag for this request,
 * read once per render and shared by the sidebar and the mobile nav. Null
 * when there is no auth context (the proxy normally prevents that here).
 */
export const getServerNavState = cache(async (): Promise<ServerNavState | null> => {
  const ctx = await getAuthContext();
  if (!ctx) return null;
  const researchOn = await isResearchPreviewOn(ctx.userId).catch(() => false);
  return { role: ctx.role, researchOn };
});
