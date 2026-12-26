// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import React from 'react';
import treeMessages from '@/messages/en/tree.json';
import type { RuledOutPerson, TreeData } from '@ancstra/shared';
import type { ProposedRelationshipForCanvas } from '@/lib/queries';

const { mutateAsync, setRuledOut, refresh, permissions, toast } = vi.hoisted(() => ({
  mutateAsync: vi.fn(async ({ personIds }: { personIds: string[] }) => ({ changed: personIds })),
  setRuledOut: vi.fn(async ({ personIds }: { personIds: string[]; ruledOut: boolean }) => ({ changed: personIds, lost: 0 })),
  refresh: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
  permissions: { value: true },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock('@/lib/trpc/client', () => ({
  trpc: {
    useUtils: () => ({ treeGroups: { list: { invalidate: vi.fn() } } }),
    person: {
      setUnconfirmed: { useMutation: () => ({ mutateAsync }) },
      setRuledOut: { useMutation: () => ({ mutateAsync: setRuledOut }) },
    },
  },
}));
vi.mock('sonner', () => ({ toast }));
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

const suggestion = { id: 'fs1', person1Id: 'Ada', person2Id: 'Fred', relationshipType: 'parent_child', reason: 'Same house in 1897.' } as ProposedRelationshipForCanvas;
const notOurs = ['Gil', 'Hal'].map((id) => ({ ...person(id, 'Pine', true), ruledOutAt: '2026-01-01', reason: 'Another village' })) as unknown as RuledOutPerson[];

const show = (treeData = data, { proposals = [], ruledOut = [] }: { proposals?: ProposedRelationshipForCanvas[]; ruledOut?: RuledOutPerson[] } = {}) =>
  render(
    <NextIntlClientProvider locale="en" messages={{ tree: treeMessages }}>
      <TreeUnconfirmed treeData={treeData} proposals={proposals} ruledOut={ruledOut} selectedId={null} onSelect={vi.fn()} onSeeOnTree={vi.fn()} />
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
    fireEvent.keyDown(screen.getByRole('button', { name: 'More actions for all of Ross' }), { key: 'Enter' });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove all' }));
    expect(globalThis.fetch).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    const [url, init] = vi.mocked(globalThis.fetch).mock.calls[0]!;
    expect(url).toBe('/api/persons/bulk');
    expect(JSON.parse(String(init!.body))).toEqual({ action: 'delete', scope: { kind: 'ids', ids: ['Carl', 'Dora'] } });
  });

  it('offers viewers no changes', () => {
    permissions.value = false;
    show(data, { proposals: [suggestion], ruledOut: notOurs });
    expect(screen.queryByRole('button', { name: /Confirm|Remove|Link|Accept|Reject|ours|Bring/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'More actions for Fred Moss' })).toBeTruthy();
  });

  it('puts suggested links first, with the reason', () => {
    show(data, { proposals: [suggestion] });
    expect(screen.getAllByRole('region')[0]).toBe(screen.getByRole('region', { name: /Suggested links/ }));
    const suggested = within(screen.getByRole('region', { name: /Suggested links/ }));
    expect(suggested.getByRole('heading', { level: 3 }).textContent).toBe('Ada Holt');
    expect(suggested.getByText('Possible child')).toBeTruthy();
    expect(suggested.getByText('Same house in 1897.')).toBeTruthy();
    expect(screen.queryByRole('region', { name: /Without relatives/ })).toBeNull();
  });

  it('accepts a link, and undoes a rejected one', async () => {
    show(data, { proposals: [suggestion] });
    fireEvent.click(screen.getByRole('button', { name: 'Accept the link for Fred Moss' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Fred Moss is linked to the tree', expect.anything()));
    const sent = () => vi.mocked(globalThis.fetch).mock.calls.map(([url, init]) => [url, JSON.parse(String(init!.body))]);
    const url = '/api/research/factsheets/fs1/relationship';
    expect(sent()).toEqual([[url, { decision: 'accept' }]]);

    fireEvent.click(screen.getByRole('button', { name: 'Reject the link for Fred Moss' }));
    await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith('Suggestion rejected', expect.anything()));
    toast.success.mock.lastCall![1].action.onClick();
    await waitFor(() => expect(sent().slice(1)).toEqual([[url, { decision: 'decline' }], [url, { decision: 'reopen' }]]));
  });

  it('says why a link was refused, and reloads what has changed', async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ code: 'too_many_parents' }), { status: 409 })) as never;
    show(data, { proposals: [suggestion] });
    fireEvent.click(screen.getByRole('button', { name: 'Accept the link for Fred Moss' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('already has two parents')));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('asks why a family is not ours, and offers to undo', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'All of Ross, 2 people: not ours' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Mark 2 people as not ours?' }));
    fireEvent.change(dialog.getByLabelText('Why? (optional)'), { target: { value: 'Another village' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Mark as not ours' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(setRuledOut).toHaveBeenCalledWith({ personIds: ['Carl', 'Dora'], ruledOut: true, reason: 'Another village' });
    toast.success.mock.lastCall![1].action.onClick();
    await waitFor(() => expect(setRuledOut).toHaveBeenLastCalledWith({ personIds: ['Carl', 'Dora'], ruledOut: false }));
  });

  it('keeps the dialog and the reason when saving fails', async () => {
    setRuledOut.mockRejectedValueOnce(new Error('offline'));
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Fred Moss: not ours' }));
    fireEvent.change(screen.getByLabelText('Why? (optional)'), { target: { value: 'A namesake' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Mark as not ours' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect((screen.getByLabelText('Why? (optional)') as HTMLTextAreaElement).value).toBe('A namesake');
  });

  it('lists who is not ours and brings them back, together or one by one', async () => {
    // Also when nobody else is left to decide about.
    show({ ...data, persons: data.persons.slice(0, 1) }, { ruledOut: notOurs });
    const section = within(screen.getByRole('region', { name: /Not ours/ }));
    expect(section.getAllByText('Another village')).toHaveLength(1);
    fireEvent.click(section.getByRole('button', { name: 'Bring back Hal Pine' }));
    await waitFor(() => expect(setRuledOut).toHaveBeenCalledWith({ personIds: ['Hal'], ruledOut: false }));
    fireEvent.click(section.getByRole('button', { name: 'Bring back all 2 people' }));
    await waitFor(() => expect(setRuledOut).toHaveBeenLastCalledWith({ personIds: ['Gil', 'Hal'], ruledOut: false }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'gil' } });
    await waitFor(() => expect(screen.queryByText('Hal Pine')).toBeNull());
    expect(screen.getByText('Gil Pine')).toBeTruthy();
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
