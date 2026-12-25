import { Suspense } from 'react';
import { getAuthContext } from '@/lib/auth/context';
import { getCachedFactsheetCount } from '@/lib/cache/factsheets';
import { getCachedInboxCount } from '@/lib/cache/inbox';
import { SidebarProvider, SidebarInset } from '@/components/ui/sidebar';
import { AppSidebar } from '@/components/app-sidebar';
import { AppSidebarSkeleton } from '@/components/skeletons/app-sidebar-skeleton';
import { AppHeader } from '@/components/app-header';
import { TooltipProvider } from '@/components/ui/tooltip';
import { HeaderProvider } from '@/lib/header-context';
import { PortraitsProvider } from '@/components/photos/person-portrait';
import { LensProvider } from '@/lib/lens/provider';
import { AccessDeniedToast } from '@/components/auth/access-denied-toast';
import { LensActiveBanner } from '@/components/lens/lens-active-banner';
import { ContextualFab } from '@/components/layout/contextual-fab';
import { MobileNav, MobileNavPlaceholder } from '@/components/layout/mobile-nav';
import { getServerNavState } from '@/lib/nav/get-server-nav-state';
import { ServerNavStateProvider } from '@/lib/nav/server-nav-state';
import { getFormFactorHint } from '@/lib/device/form-factor-server';
import { FormFactorProvider } from '@/lib/device/form-factor';
import { InstallPrompt } from '@/components/pwa/install-prompt';

// Auth/membership enforcement lives in proxy.ts — by the time this layout
// renders, the user is authenticated AND has at least one family membership
// (or has a stale JWT, in which case getAuthContext falls back to DB).
async function AppSidebarServer() {
  const authContext = await getAuthContext();
  if (!authContext) return null;
  const [factsheetCount, inboxCount, navState, hint] = await Promise.all([
    getCachedFactsheetCount(authContext.dbFilename),
    getCachedInboxCount(authContext.dbFilename),
    getServerNavState(),
    getFormFactorHint(),
  ]);
  // Phones navigate from the bottom bar; with the hint the sidebar renders
  // nothing there instead of hydrating hidden desktop markup.
  const sidebar = (
    <FormFactorProvider hint={hint}>
      <AppSidebar factsheetCount={factsheetCount} inboxCount={inboxCount} />
    </FormFactorProvider>
  );
  return navState ? <ServerNavStateProvider value={navState}>{sidebar}</ServerNavStateProvider> : sidebar;
}

/**
 * The mobile nav and add button with the server-resolved role, so
 * permissioned tabs (Tree, Research) and the button are in the server HTML
 * instead of appearing after the client session loads.
 */
async function MobileNavServer() {
  const navState = await getServerNavState();
  const nav = (
    <>
      <MobileNav />
      {/* Mobile-only floating action button. Picks its primary action from
          the current pathname; renders nothing on routes without a
          registered action. md:hidden via the component itself. Sits above
          the bottom dock, and reads the same server role so it's in the
          first paint. */}
      <ContextualFab />
    </>
  );
  if (!navState) return nav;
  return <ServerNavStateProvider value={navState}>{nav}</ServerNavStateProvider>;
}

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <TooltipProvider>
      <HeaderProvider>
        <LensProvider>
          <SidebarProvider defaultOpen={false}>
            <Suspense fallback={<AppSidebarSkeleton />}>
              <AppSidebarServer />
            </Suspense>
            <SidebarInset>
              {/* Surfaces a one-shot toast when a server page guard redirected
                  the user away with ?denied=<permission>; lives at the layout
                  level so every (auth) route benefits without per-page wiring.
                  Wrapped in Suspense because useSearchParams() bails out of
                  prerendering with cacheComponents otherwise. */}
              <Suspense fallback={null}>
                <AccessDeniedToast />
              </Suspense>
              {/* Sticky banner above the header — visible across every route in
                  this group whenever a lens is active, hidden otherwise. */}
              <LensActiveBanner />
              <AppHeader />
              <div className="min-w-0 flex-1 pb-14 md:pb-0">
                {/* Suspense boundary for sub-page children. The previous layout
                    implicitly provided one via <Suspense><AuthGate>{children}</AuthGate>.
                    Now that AuthGate is gone, sub-pages with top-level awaits
                    (e.g. /settings/members) need this boundary so cacheComponents
                    doesn't flag uncached-data-outside-Suspense. Per-segment
                    loading.tsx fallbacks (where present) still take precedence.
                    `pb-14 md:pb-0` clears the mobile bottom dock; the dock
                    itself owns its own safe-area inset via `pb-safe`. */}
                <Suspense>
                  <PortraitsProvider>{children}</PortraitsProvider>
                </Suspense>
              </div>
              {/* Mobile-only primary navigation. Renders the dock (hybrid
                  default) or the full tab bar (NEXT_PUBLIC_SIDEBAR_VARIANT=
                  tabbar-full). Sits above the home indicator via pb-safe;
                  hidden on md+. */}
              <Suspense fallback={<MobileNavPlaceholder />}>
                <MobileNavServer />
              </Suspense>
              {/* Mobile-only PWA install banner. Renders nothing until Chrome
                  fires beforeinstallprompt and the user has not suppressed it
                  in the last 30 days. Sits above the bottom dock. */}
              <InstallPrompt />
            </SidebarInset>
          </SidebarProvider>
        </LensProvider>
      </HeaderProvider>
    </TooltipProvider>
  );
}
