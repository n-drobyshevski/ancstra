// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { AppHeader } from '@/components/app-header';
import { TooltipProvider } from '@/components/ui/tooltip';
import { HeaderProvider, useSetHeaderLeaf } from '@/lib/header-context';
import navigationMessages from '@/messages/en/navigation.json';
import commonMessages from '@/messages/en/common.json';
import React from 'react';

const messages = { navigation: navigationMessages, common: commonMessages };

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <TooltipProvider>
        <HeaderProvider>{ui}</HeaderProvider>
      </TooltipProvider>
    </NextIntlClientProvider>,
  );
}

// ── sidebar (throws without SidebarProvider) ──────────────────────────────────
// UserButton (now also in AppHeader) calls useSidebar() unconditionally, so
// stub that too. SidebarMenuItem / SidebarMenuButton are pulled in by
// LocaleSwitcher, which the account menu imports for its locale hook.
vi.mock('@/components/ui/sidebar', () => ({
  SidebarTrigger: () => <button data-testid="sidebar-trigger" />,
  useSidebar: () => ({ setOpenMobile: vi.fn(), state: 'expanded' }),
  SidebarMenuItem: ({ children }: { children: React.ReactNode }) =>
    React.createElement('div', null, children),
  SidebarMenuButton: ({ children }: { children: React.ReactNode }) =>
    React.createElement('button', null, children),
}));

// ── lens provider (used transitively by PlatformAdminOnly inside UserButton) ──
vi.mock('@/lib/lens/provider', () => ({
  useLens: () => ({ lens: null }),
}));

// ── next-themes ───────────────────────────────────────────────────────────────
vi.mock('next-themes', () => ({
  useTheme: () => ({ setTheme: vi.fn() }),
}));

// ── dropdown-menu: render inline (no Radix portal) so items appear in the DOM ──
// dropdownOpen is module-level state the mock components share between renders.
let dropdownOpen = false;

vi.mock('@/components/ui/dropdown-menu', () => {
  return {
    DropdownMenu: ({ children }: { children: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),

    // Render as a plain button wrapping children; click toggles dropdownOpen.
    DropdownMenuTrigger: ({
      children,
    }: {
      children: React.ReactNode;
      asChild?: boolean;
    }) =>
      React.createElement(
        'button',
        {
          'data-testid': 'dropdown-trigger',
          onClick: () => {
            dropdownOpen = !dropdownOpen;
          },
        },
        children,
      ),

    // Render content inline when open; null when closed.
    DropdownMenuContent: ({
      children,
    }: {
      children: React.ReactNode;
      align?: string;
    }) =>
      dropdownOpen
        ? React.createElement(
            'div',
            { 'data-testid': 'dropdown-content' },
            children,
          )
        : null,

    DropdownMenuItem: ({
      children,
      onClick,
      onSelect,
      className,
    }: {
      children: React.ReactNode;
      onClick?: () => void;
      onSelect?: () => void;
      className?: string;
    }) =>
      React.createElement(
        'div',
        { role: 'menuitem', onClick: onClick ?? onSelect, className },
        children,
      ),

    // LocaleSwitcher (header variant) renders these — stub minimally.
    DropdownMenuLabel: ({
      children,
      className,
    }: {
      children: React.ReactNode;
      className?: string;
    }) => React.createElement('div', { className }, children),

    DropdownMenuSeparator: () => React.createElement('hr'),
  };
});

// ── next-auth ─────────────────────────────────────────────────────────────────
const mockUseSession = vi.fn();
vi.mock('next-auth/react', () => ({
  useSession: () => mockUseSession(),
}));

// ── next/navigation ───────────────────────────────────────────────────────────
let mockPathname = '/tree';
const mockRouterPush = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockRouterPush, replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => mockPathname,
}));

// ── popover + command: render inline so the list is in the DOM ──────────────
let popoverOpen = false;
vi.mock('@/components/ui/popover', () => ({
  Popover: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
  PopoverTrigger: ({ children }: { children: React.ReactElement<{ onClick?: () => void }> }) =>
    React.cloneElement(children, { onClick: () => { popoverOpen = true; } }),
  PopoverContent: ({ children }: { children: React.ReactNode }) =>
    popoverOpen ? React.createElement('div', { 'data-testid': 'switcher-content' }, children) : null,
}));
vi.mock('@/components/ui/command', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  return {
    Command: Pass,
    CommandList: Pass,
    CommandEmpty: () => null,
    CommandSeparator: () => React.createElement('hr'),
    CommandInput: ({ placeholder }: { placeholder?: string }) => React.createElement('input', { placeholder }),
    CommandGroup: ({ children, heading }: { children?: React.ReactNode; heading?: string }) =>
      React.createElement('div', null, heading ? React.createElement('p', null, heading) : null, children),
    CommandItem: ({ children, onSelect }: { children?: React.ReactNode; onSelect?: () => void }) =>
      React.createElement('div', { role: 'option', onClick: onSelect }, children),
  };
});

vi.mock('@/components/auth/role-gate', () => ({
  RoleGate: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
}));

// ── tRPC client ───────────────────────────────────────────────────────────────
const mockListMineUseQuery = vi.fn();
vi.mock('@/lib/trpc/client', () => ({
  trpc: { family: { listMine: { useQuery: () => mockListMineUseQuery() } } },
}));

// ── helpers ───────────────────────────────────────────────────────────────────
type FamilyRole = 'owner' | 'admin' | 'editor' | 'viewer';
function makeFamily(id: string, name: string, role: FamilyRole, isActive = false) {
  return { id, name, role, isActive };
}

const assign = vi.fn();

function rerenderHeader(rerender: (ui: React.ReactElement) => void) {
  rerender(
    <NextIntlClientProvider locale="en" messages={messages}>
      <TooltipProvider>
        <HeaderProvider>
          <AppHeader />
        </HeaderProvider>
      </TooltipProvider>
    </NextIntlClientProvider>,
  );
}

describe('FamilySwitcher in AppHeader', () => {
  beforeEach(() => {
    popoverOpen = false;
    mockPathname = '/tree';
    mockRouterPush.mockReset();
    assign.mockReset();
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, assign } });
    mockUseSession.mockReturnValue({ data: null, status: 'unauthenticated', update: vi.fn() });
  });

  it('shows the family even when the user has only one', () => {
    mockListMineUseQuery.mockReturnValue({ data: [makeFamily('f1', 'Smith Family', 'owner', true)], isLoading: false });
    renderWithIntl(<AppHeader />);
    expect(screen.getByText('Smith Family')).toBeDefined();
  });

  it('labels the trigger with the family the server marked active, not the first row', () => {
    mockListMineUseQuery.mockReturnValue({
      data: [makeFamily('f1', 'Smith Family', 'owner'), makeFamily('f2', 'Jones Family', 'editor', true)],
      isLoading: false,
    });
    renderWithIntl(<AppHeader />);
    expect(screen.getByRole('button', { name: /Jones Family/ })).toBeDefined();
  });

  it('lists every family with its role, plus settings and create actions', () => {
    mockListMineUseQuery.mockReturnValue({
      data: [makeFamily('f1', 'Smith Family', 'owner', true), makeFamily('f2', 'Jones Family', 'editor')],
      isLoading: false,
    });
    const { rerender } = renderWithIntl(<AppHeader />);
    fireEvent.click(screen.getByRole('button', { name: /Smith Family/ }));
    rerenderHeader(rerender);

    expect(screen.getByText('Jones Family')).toBeDefined();
    expect(screen.getByText('Owner')).toBeDefined();
    expect(screen.getByText('Editor')).toBeDefined();
    expect(screen.getByText('Family settings')).toBeDefined();
    expect(screen.getByText('New family tree')).toBeDefined();
  });

  it('switching does a full load of the same section in the other family', () => {
    mockPathname = '/persons/abc-123';
    mockListMineUseQuery.mockReturnValue({
      data: [makeFamily('f1', 'Smith Family', 'owner', true), makeFamily('f2', 'Jones Family', 'editor')],
      isLoading: false,
    });
    const { rerender } = renderWithIntl(<AppHeader />);
    fireEvent.click(screen.getByRole('button', { name: /Smith Family/ }));
    rerenderHeader(rerender);
    fireEvent.click(screen.getByText('Jones Family'));

    expect(assign).toHaveBeenCalledWith('/persons?family=f2');
    expect(mockRouterPush).not.toHaveBeenCalled();
  });

  it('picking the current family just closes the list', () => {
    mockListMineUseQuery.mockReturnValue({
      data: [makeFamily('f1', 'Smith Family', 'owner', true), makeFamily('f2', 'Jones Family', 'editor')],
      isLoading: false,
    });
    const { rerender } = renderWithIntl(<AppHeader />);
    fireEvent.click(screen.getByRole('button', { name: /Smith Family/ }));
    rerenderHeader(rerender);
    const options = screen.getAllByRole('option');
    fireEvent.click(options[0]);
    expect(assign).not.toHaveBeenCalled();
  });

  it('shows the current section after the family', () => {
    mockListMineUseQuery.mockReturnValue({ data: [makeFamily('f1', 'Smith Family', 'owner', true)], isLoading: false });
    renderWithIntl(<AppHeader />);
    const current = screen.getByText('Tree');
    expect(current.closest('a')).toBeNull();
    expect(current.closest('li')?.getAttribute('aria-current')).toBe('page');
  });

  it('inside a section, links the section and marks the open object as current', () => {
    mockPathname = '/persons/abc-123';
    mockListMineUseQuery.mockReturnValue({ data: [makeFamily('f1', 'Smith Family', 'owner', true)], isLoading: false });
    function PersonPage() {
      useSetHeaderLeaf('Pavel Novikov');
      return null;
    }
    renderWithIntl(<><AppHeader /><PersonPage /></>);
    expect(screen.getByRole('link', { name: 'People' }).getAttribute('href')).toBe('/persons');
    expect(screen.getByText('Pavel Novikov').getAttribute('aria-current')).toBe('page');
  });

  it('keeps the locale in the section link', () => {
    mockPathname = '/ru/persons/abc-123';
    mockListMineUseQuery.mockReturnValue({ data: [makeFamily('f1', 'Smith Family', 'owner', true)], isLoading: false });
    renderWithIntl(<AppHeader />);
    expect(screen.getByRole('link', { name: 'People' }).getAttribute('href')).toBe('/ru/persons');
  });
});
