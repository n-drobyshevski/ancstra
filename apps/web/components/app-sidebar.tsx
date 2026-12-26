'use client';

import { LocaleSwitcher } from '@/components/sidebar/locale-switcher';
import { ThemePrefRow } from '@/components/mode-toggle';
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from '@/components/ui/drawer';
import { useResearchPreview } from '@/hooks/use-experimental-features';
import type { CSSProperties } from 'react';
import { Link, usePathname } from '@/i18n/navigation';
import {
  Home,
  Users,
  GitBranch,
  MapPinned,
  FileText,
  Search,
  ArrowLeftRight,
  Activity,
  BarChart3,
  Settings,
  HelpCircle,
  FileStack,
  Workflow,
  Inbox,
  type LucideIcon,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { Permission } from '@ancstra/auth/types';
import { LensSelector } from '@/components/sidebar/lens-selector';
import { AppVersionBadge } from '@/components/app-version-badge';
import { useVisibleNavItems } from '@/lib/nav/visible-items';
import { docsUrl } from '@/lib/docs-url';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarMenuBadge,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar';

type NavItemKey =
  | 'dashboard'
  | 'people'
  | 'tree'
  | 'map'
  | 'recordSearch'
  | 'inbox'
  | 'records'
  | 'factsheets'
  | 'threads'
  | 'importExport'
  | 'activity'
  | 'dataQuality';

interface NavItem {
  /** Translation key under `navigation.items.*` */
  key: NavItemKey;
  href: string;
  icon: LucideIcon;
  badge?: number;
  /**
   * Required permission to see this item. Single = AND. Array = OR (item is
   * visible if the user holds at least one of the listed permissions). Items
   * with no permission are universally visible.
   *
   * Server-side enforcement (tRPC `protectedProcedure`, RSC `requirePagePermission`)
   * is the source of truth; this filter is affordance hiding only.
   */
  permission?: Permission | Permission[];
}

const coreItems: NavItem[] = [
  { key: 'dashboard', href: '/dashboard', icon: Home },
  { key: 'people', href: '/persons', icon: Users },
  { key: 'tree', href: '/tree', icon: GitBranch, permission: 'tree:view' },
  { key: 'map', href: '/map', icon: MapPinned, permission: 'tree:view' },
];

/** Core pages the phones' bottom bar has no room for. */
const moreItems = coreItems.filter((item) => item.key === 'map');

const researchItems: NavItem[] = [
  { key: 'recordSearch', href: '/research', icon: Search, permission: 'ai:research' },
  { key: 'inbox', href: '/inbox', icon: Inbox, permission: 'ai:research' },
  { key: 'records', href: '/research/records', icon: FileText, permission: 'ai:research' },
  {
    key: 'factsheets',
    href: '/research/factsheets',
    icon: FileStack,
    permission: 'ai:research',
  },
  {
    key: 'threads',
    href: '/research/threads',
    icon: Workflow,
    permission: 'ai:research',
  },
];

const dataItems: NavItem[] = [
  {
    key: 'importExport',
    href: '/data',
    icon: ArrowLeftRight,
    // Visible if the user can do EITHER side — page itself routes to the
    // correct tab based on which permission they hold.
    permission: ['gedcom:import', 'gedcom:export'],
  },
  {
    key: 'dataQuality',
    href: '/analytics/quality',
    icon: BarChart3,
    permission: 'activity:view',
  },
  { key: 'activity', href: '/activity', icon: Activity, permission: 'activity:view' },
];

function NavGroup({
  label,
  items,
  pathname,
  className,
  style,
  onNavigate,
}: {
  label?: string;
  items: NavItem[];
  pathname: string;
  className?: string;
  style?: CSSProperties;
  /** Called after a link is followed (closes whichever menu holds the group). */
  onNavigate?: () => void;
}) {
  const { setOpenMobile } = useSidebar();
  const t = useTranslations('navigation.items');
  const visible = useVisibleNavItems(items);

  // Collapse the entire group when nothing is visible. Avoids a stranded
  // section header (e.g. "Research") when a viewer lens hides every child.
  if (visible.length === 0) return null;

  return (
    <SidebarGroup className={className} style={style}>
      {label && <SidebarGroupLabel>{label}</SidebarGroupLabel>}
      <SidebarMenu>
        {visible.map((item) => {
          const hasMoreSpecificMatch = visible.some(
            (other) =>
              other.href !== item.href &&
              other.href.startsWith(item.href) &&
              pathname.startsWith(other.href)
          );
          const isActive = pathname.startsWith(item.href) && !hasMoreSpecificMatch;
          const title = t(item.key);

          return (
            <SidebarMenuItem key={item.href}>
              <SidebarMenuButton
                asChild
                isActive={isActive}
                tooltip={title}
              >
                <Link href={item.href} onClick={() => { setOpenMobile(false); onNavigate?.(); }}>
                  <item.icon />
                  <span>{title}</span>
                </Link>
              </SidebarMenuButton>
              {item.badge != null && item.badge > 0 && (
                <SidebarMenuBadge className="bg-primary/20 text-primary">
                  {item.badge}
                </SidebarMenuBadge>
              )}
            </SidebarMenuItem>
          );
        })}
      </SidebarMenu>
    </SidebarGroup>
  );
}

interface AppSidebarProps {
  factsheetCount?: number;
  inboxCount?: number;
}

export function AppSidebar({ factsheetCount = 0, inboxCount = 0 }: AppSidebarProps) {
  const pathname = usePathname();
  const locale = useLocale();
  const { setOpenMobile, openMobile, isMobile } = useSidebar();
  const tNav = useTranslations('navigation');
  const tGroups = useTranslations('navigation.groups');
  const tItems = useTranslations('navigation.items');
  const tTooltips = useTranslations('navigation.tooltips');
  // Research is a preview area: its group only appears once turned on in Labs.
  const researchOn = useResearchPreview();

  // Inject live badge counts into nav items
  const researchWithBadges = researchItems.map((item) => {
    if (item.href === '/research/factsheets') return { ...item, badge: factsheetCount };
    if (item.href === '/inbox') return { ...item, badge: inboxCount };
    return item;
  });

  // Stagger nav group entrance only when the mobile drawer opens — desktop
  // users would otherwise see this animation on every navigation. Each
  // group is offset 30 ms; total 90 ms across three groups. `fill-mode-both`
  // keeps the initial (invisible) frame applied during the delay so groups
  // don't flash visible before their turn.
  const staggerClass =
    openMobile && isMobile
      ? 'motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-left-2 motion-safe:duration-200 motion-safe:fill-mode-both'
      : undefined;
  const staggerStyle = (i: number): CSSProperties | undefined =>
    openMobile && isMobile ? { animationDelay: `${i * 30}ms` } : undefined;

  return (
    <>
    {isMobile && (
      <MobileMoreSheet
        open={openMobile}
        onOpenChange={setOpenMobile}
        researchItems={researchOn ? researchWithBadges : []}
      />
    )}
    <Sidebar collapsible="icon" mobile="none" role="navigation" aria-label={tNav('ariaLabel')}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <Link href="/dashboard" onClick={() => setOpenMobile(false)}>
                <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                  <span className="text-sm font-bold">A</span>
                </div>
                <span className="font-semibold">{tNav('brand')}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <NavGroup
          items={coreItems}
          pathname={pathname}
          className={staggerClass}
          style={staggerStyle(0)}
        />
        {researchOn && (
          <NavGroup
            label={tGroups('research')}
            items={researchWithBadges}
            pathname={pathname}
            className={staggerClass}
            style={staggerStyle(1)}
          />
        )}
        <NavGroup
          label={tGroups('data')}
          items={dataItems}
          pathname={pathname}
          className={staggerClass}
          style={staggerStyle(2)}
        />
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          {/* Inline footer: highest-frequency secondary actions stay visible. */}
          <LensSelector />
          <SidebarMenuItem>
            <SidebarMenuButton asChild tooltip={tTooltips('settings')}>
              <Link href="/settings" onClick={() => setOpenMobile(false)}>
                <Settings />
                <span>{tItems('settings')}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton asChild tooltip={tTooltips('help')}>
              <a
                href={docsUrl(locale, '')}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setOpenMobile(false)}
              >
                <HelpCircle />
                <span>{tItems('help')}</span>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        <AppVersionBadge />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
    </>
  );
}

/**
 * Phones: "More" in the bottom bar opens this sheet from the bottom, next to
 * the thumb that tapped it. It lists only what the bar doesn't already
 * have (Dashboard, People and Tree are one tap away down there).
 */
function MobileMoreSheet({
  open,
  onOpenChange,
  researchItems: research,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  researchItems: NavItem[];
}) {
  const pathname = usePathname();
  const locale = useLocale();
  const tGroups = useTranslations('navigation.groups');
  const tItems = useTranslations('navigation.items');
  const tDock = useTranslations('navigation.mobileDock');
  const close = () => onOpenChange(false);

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent className="bg-sidebar text-sidebar-foreground pb-safe">
        <DrawerTitle className="sr-only">{tDock('more')}</DrawerTitle>
        <DrawerDescription className="sr-only">{tDock('moreDescription')}</DrawerDescription>
        <div className="overflow-y-auto overscroll-contain px-2 pb-3 pt-1 [&_[data-sidebar=menu-button]]:h-11 [&_[data-sidebar=menu-button]]:text-[15px]">
          <NavGroup items={moreItems} pathname={pathname} onNavigate={close} />
          {research.length > 0 && (
            <NavGroup label={tGroups('research')} items={research} pathname={pathname} onNavigate={close} />
          )}
          <NavGroup label={tGroups('data')} items={dataItems} pathname={pathname} onNavigate={close} />
          {/* Preferences sit with Settings and Help as ordinary rows; the
              header has no room for language and theme on phones. */}
          <SidebarGroup>
            <SidebarMenu>
              <LensSelector />
              <LocaleSwitcher />
              <ThemePrefRow />
              <SidebarMenuItem>
                <SidebarMenuButton asChild isActive={pathname.includes('/settings')}>
                  <Link href="/settings" onClick={close}>
                    <Settings />
                    <span>{tItems('settings')}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton asChild>
                  <a href={docsUrl(locale, '')} target="_blank" rel="noopener noreferrer" onClick={close}>
                    <HelpCircle />
                    <span>{tItems('help')}</span>
                  </a>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroup>
          <AppVersionBadge />
        </div>
      </DrawerContent>
    </Drawer>
  );
}
