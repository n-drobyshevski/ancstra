import { Suspense } from 'react';
import { SettingsNav } from '@/components/settings/settings-nav';
import { SettingsMobileTabs } from '@/components/settings/settings-mobile-tabs';
import { SettingsRoleProvider } from '@/components/settings/settings-role';
import { PagePadding } from '@/components/page-padding';
import { getAuthContext } from '@/lib/auth/context';

export default function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Not awaited: the menus unwrap it inside their own Suspense boundaries, so
  // the layout stays in the static shell and pages don't wait on it.
  // getAuthContext is cached per render, so the page's own auth call reuses it.
  const role = getAuthContext().then((ctx) => ctx?.role ?? null, () => null);

  return (
    <PagePadding>
      <SettingsRoleProvider role={role}>
        <div className="md:flex md:min-h-[calc(100vh-4rem)] md:gap-6">
          <Suspense fallback={<SettingsNav pending />}>
            <SettingsNav />
          </Suspense>
          <div className="flex-1 min-w-0 overflow-y-auto">
            {/* Mobile-only horizontal tab strip — md:hidden via the component.
                Self-suppresses on /settings (dashboard cards serve that role). */}
            <Suspense fallback={<SettingsMobileTabs pending />}>
              <SettingsMobileTabs />
            </Suspense>
            {children}
          </div>
        </div>
      </SettingsRoleProvider>
    </PagePadding>
  );
}
