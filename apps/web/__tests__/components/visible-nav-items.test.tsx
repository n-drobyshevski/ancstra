// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import React from 'react';
import type { EffectiveMembership } from '@/lib/auth/use-has-permission';

let membership: EffectiveMembership | null = null;
vi.mock('@/lib/auth/use-has-permission', () => ({
  useEffectiveMembership: () => membership,
}));

import { useVisibleNavItems } from '@/lib/nav/visible-items';
import { ServerNavStateProvider, type ServerNavState } from '@/lib/nav/server-nav-state';

const ITEMS = [
  { key: 'dashboard' },
  { key: 'tree', permission: 'tree:view' as const },
  { key: 'import', permission: 'gedcom:import' as const },
];

function keys(server?: ServerNavState) {
  const wrapper = server
    ? ({ children }: { children: React.ReactNode }) => (
        <ServerNavStateProvider value={server}>{children}</ServerNavStateProvider>
      )
    : undefined;
  const { result } = renderHook(() => useVisibleNavItems(ITEMS), { wrapper });
  return result.current.map((i) => i.key);
}

describe('useVisibleNavItems', () => {
  beforeEach(() => {
    membership = null;
  });

  it('hides permissioned items while the session loads when the server role is unknown', () => {
    expect(keys()).toEqual(['dashboard']);
  });

  it('uses the server-resolved role while the client session is still loading', () => {
    expect(keys({ role: 'viewer', researchOn: false })).toEqual(['dashboard', 'tree']);
    expect(keys({ role: 'owner', researchOn: false })).toEqual(['dashboard', 'tree', 'import']);
  });

  it('prefers the client session once it has loaded', () => {
    membership = { familyId: 'f', role: 'viewer', actualRole: 'owner', dbFilename: 'x' };
    expect(keys({ role: 'owner', researchOn: false })).toEqual(['dashboard', 'tree']);
  });
});
