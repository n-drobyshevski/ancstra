// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import React from 'react';
import treeMessages from '@/messages/en/tree.json';
import type { TreeData } from '@ancstra/shared';

const { mutateAsync, refresh, permissions } = vi.hoisted(() => ({
  mutateAsync: vi.fn(async ({ personIds }: { personIds: string[] }) => ({ changed: personIds })),
  refresh: vi.fn(),
  permissions: { value: true },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock('@/lib/trpc/client', () => ({
  trpc: {
    useUtils: () => ({ treeGroups: { list: { invalidate: vi.fn() } } }),
    person: { setUnconfirmed: { useMutation: () => ({ mutateAsync }) } },
  },
}));
vi.mock('@/components/person-link-dialog', () => ({ PersonLinkDialog: () => null }));
vi.mock('@/lib/auth/use-has-permission', () => ({ useHasPermission: () => permissions.value }));

const { TreeUnconfirmed, UnconfirmedGraphEmpty } = await import('@/components/tree/tree-unconfirmed');
const { UnconfirmedViewSwitch } = await import('@/components/tree/unconfirmed-view-switch');
const { TreeViewToggle } = await import('@/components/tree/tree-view-toggle');
const { UnconfirmedToggle } = await import('@/components/tree/unconfirmed-toggle');

const person = (id: string, surname: string, unconfirmed: boolean) =>
  ({ id, givenName: id, surname, sex: 'U', isLiving: false, birthDate: null, deathDate: null, unconfirmed });
const data = {
  persons: [person('Ada', 'Holt', false), person('Carl', 'Ross', true), person('Dora', 'Ross', true), person('Fred', 'Moss', true)],
  families: [{ id: 'r', partner1Id: 'Carl', partner2Id: null, relationshipType: 'unknown', validationStatus: 'confirmed' }],
  childLinks: [{ familyId: 'r', personId: 'Dora', validationStatus: 'confirmed' }],
} as unknown as TreeData;

const show = (treeData = data) =>
  render(
    <NextIntlClientProvider locale="en" messages={{ tree: treeMessages }}>
      <TreeUnconfirmed treeData={treeData} selectedId={null} onSelect={vi.fn()} onSeeOnTree={vi.fn()} />
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  permissions.value = true;
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ affected: 2 }))) as never;
});

describe('TreeUnconfirmed', () => {
  it('lists separate families and people without relatives, not confirmed ones', () => {
    show();
    const families = within(screen.getByRole('region', { name: /Separate families/ }));
    expect(families.getByRole('heading', { level: 3 }).textContent).toContain('2 people');
    expect(within(screen.getByRole('region', { name: /Without relatives/ })).getByText('Fred Moss')).toBeTruthy();
    expect(screen.queryByText('Ada Holt')).toBeNull();
  });

  it('confirms one person or a whole family', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Fred Moss' }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(mutateAsync).toHaveBeenCalledWith({ personIds: ['Fred'], unconfirmed: false });
    fireEvent.click(screen.getByRole('button', { name: /Confirm all of Ross/ }));
    await waitFor(() => expect(mutateAsync).toHaveBeenLastCalledWith({ personIds: ['Carl', 'Dora'], unconfirmed: false }));
  });

  it('asks before removing a family', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: /Remove all of Ross/ }));
    expect(globalThis.fetch).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    const [url, init] = vi.mocked(globalThis.fetch).mock.calls[0]!;
    expect(url).toBe('/api/persons/bulk');
    expect(JSON.parse(String(init!.body))).toEqual({ action: 'delete', scope: { kind: 'ids', ids: ['Carl', 'Dora'] } });
  });

  it('offers viewers no changes', () => {
    permissions.value = false;
    show();
    expect(screen.queryByRole('button', { name: /Confirm|Remove|Link/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'More actions for Fred Moss' })).toBeTruthy();
  });

  it('says so when everyone is confirmed', () => {
    show({ ...data, persons: data.persons.slice(0, 1) });
    expect(screen.getByRole('heading', { name: 'Everyone is confirmed' })).toBeTruthy();
  });
});

describe('UnconfirmedToggle', () => {
  const toggle = (count: number, shown: boolean, onChange = vi.fn()) => {
    render(
      <NextIntlClientProvider locale="en" messages={{ tree: treeMessages }}>
        <UnconfirmedToggle count={count} shown={shown} onChange={onChange} />
      </NextIntlClientProvider>,
    );
    return onChange;
  };

  it('switches them on and off, and is absent when there is nobody to show', () => {
    const onChange = toggle(151, false);
    fireEvent.click(screen.getByRole('button', { name: /151 unconfirmed people/ }));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('is absent when there is nobody to show', () => {
    toggle(0, false);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('unconfirmed people as a graph', () => {
  const wrap = (ui: React.ReactNode) =>
    render(<NextIntlClientProvider locale="en" messages={{ tree: treeMessages }}>{ui}</NextIntlClientProvider>);

  it('is one click away from the list, and back', () => {
    const onSetChart = vi.fn();
    wrap(<UnconfirmedViewSwitch chart="unconfirmed" onSetChart={onSetChart} />);
    expect(screen.getByRole('tab', { name: 'As list' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'As graph' }));
    expect(onSetChart).toHaveBeenCalledWith('unconfirmed-graph');
  });

  it('keeps the Unconfirmed tab selected', () => {
    wrap(<TreeViewToggle view="canvas" onSetView={vi.fn()} chart="unconfirmed-graph" onSetChart={vi.fn()} />);
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Unconfirmed');
  });

  it('says why it is empty', () => {
    const { unmount } = wrap(<UnconfirmedGraphEmpty treeData={data} />);
    expect(screen.getByRole('heading', { name: 'Nobody to draw here' })).toBeTruthy();
    unmount();
    wrap(<UnconfirmedGraphEmpty treeData={{ ...data, persons: data.persons.slice(0, 1) }} />);
    expect(screen.getByRole('heading', { name: 'Everyone is confirmed' })).toBeTruthy();
  });
});
