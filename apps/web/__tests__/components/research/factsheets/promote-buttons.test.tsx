// @vitest-environment jsdom
/** What each "add to tree" button sends. The server refuses a request without a reason. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { ReactFlowProvider } from '@xyflow/react';
import type { ComponentProps, ReactNode } from 'react';
import factsheetMessages from '@/messages/en/factsheet.json';
import researchMessages from '@/messages/en/research.json';
import treeMessages from '@/messages/en/tree.json';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), Link: 'a' }));

const match = { personId: 'p9', givenName: 'Ada', surname: 'Holm', score: 0.9, matched: ['name'], contradicts: [], matchedFields: ['name'] };
vi.mock('@/lib/research/factsheet-client', async (original) => ({
  ...(await original<typeof import('@/lib/research/factsheet-client')>()),
  useFactsheetDetail: () => ({ detail: { id: 'f1', title: 'Ada Holm', status: 'ready', facts: [], links: [{ id: 'l1' }] }, isLoading: false }),
  useFactsheetDuplicates: () => ({ matches: [match], isLoading: false }),
}));

import { DraftFactsheetNode } from '@/components/tree/draft-factsheet-node';
import { AddToTreeDialog } from '@/components/research/factsheets/add-to-tree-dialog';

const fetchMock = vi.fn();
let refusal: { status: number; body: unknown } | null;
const URL = '/api/research/factsheets/f1/promote';
const sent = () => fetchMock.mock.calls.filter(([url]) => url === URL).map(([, init]) => JSON.parse(init.body));

beforeEach(() => {
  vi.clearAllMocks();
  refusal = null;
  fetchMock.mockImplementation(async (url: string) => {
    if (url.endsWith('/duplicates')) return new Response(JSON.stringify({ matches: [match] }));
    return new Response(JSON.stringify(refusal?.body ?? {}), { status: refusal?.status ?? 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const shown = (children: ReactNode) => render(
  <NextIntlClientProvider locale="en" messages={{ tree: treeMessages, factsheet: factsheetMessages, research: researchMessages }}>{children}</NextIntlClientProvider>,
);

describe('draft card on the tree', () => {
  const show = (onPromoted: () => void) => shown(
    <ReactFlowProvider><DraftFactsheetNode data={{ factsheetId: 'f1', onPromoted, onCancel: vi.fn() }} /></ReactFlowProvider>,
  );

  it('adds a linked factsheet with its family', async () => {
    const onPromoted = vi.fn();
    show(onPromoted);
    fireEvent.click(screen.getByRole('button', { name: 'Add with linked factsheets' }));
    await waitFor(() => expect(onPromoted).toHaveBeenCalled());
    expect(sent()).toEqual([{ mode: 'create', cluster: true, reason: expect.stringMatching(/\S/) }]);
  });

  it('merges into the person it matched, without the family', async () => {
    const onPromoted = vi.fn();
    show(onPromoted);
    fireEvent.click(screen.getByRole('button', { name: 'Add the facts to them' }));
    await waitFor(() => expect(onPromoted).toHaveBeenCalled());
    expect(sent()).toEqual([{ mode: 'merge', mergeTargetPersonId: 'p9', reason: expect.stringMatching(/\S/) }]);
    expect(toast.success).toHaveBeenCalledWith('Facts added to Ada Holm');
  });

  it('says that the links are the problem when the server refuses them', async () => {
    refusal = { status: 422, body: { error: 'ClusterFamilyInvalid', message: '"Kid" is linked to 3 parents.' } };
    show(vi.fn());
    fireEvent.click(screen.getByRole('button', { name: 'Add with linked factsheets' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(treeMessages.draftFactsheet.linksWrong));
  });
});

describe('add to tree dialog', () => {
  type Sheet = ComponentProps<typeof AddToTreeDialog>['sheet'];
  const sheet: Sheet = {
    id: 'f1', title: 'Ada Holm',
    cluster: [{ id: 'f1', title: 'Ada Holm', blocked: null }, { id: 'f2', title: 'Bo Holm', blocked: null }],
    relatives: [], linkProblems: { alone: [], together: [] },
  };
  const show = async (over: Partial<Sheet> = {}) => {
    const onOpenChange = vi.fn();
    shown(<AddToTreeDialog sheet={{ ...sheet, ...over }} open onOpenChange={onOpenChange} />);
    await screen.findByRole('radio', { name: /Ada Holm/ });
    return onOpenChange;
  };
  const submit = () => screen.getByRole('button', { name: 'Add to tree' }) as HTMLButtonElement;

  it('waits for a choice when someone in the tree looks the same', async () => {
    await show();
    expect(submit().disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'A new person' }));
    expect(submit().disabled).toBe(false);
  });

  it('adds the linked factsheets only when asked to', async () => {
    const onOpenChange = await show();
    fireEvent.click(screen.getByRole('radio', { name: 'A new person' }));
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(submit());
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(sent()).toEqual([{ mode: 'create', cluster: true, reason: expect.stringMatching(/\S/) }]);
  });

  it('merges only this factsheet, also when it has links', async () => {
    const onOpenChange = await show();
    fireEvent.click(screen.getByRole('radio', { name: 'A new person' }));
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('radio', { name: /Ada Holm/ }));
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(submit());
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(sent()).toEqual([{ mode: 'merge', mergeTargetPersonId: 'p9', cluster: false, reason: expect.stringMatching(/\S/) }]);
  });

  it('names the relatives in the tree, and says which links stand in the way', async () => {
    await show({
      relatives: [{ id: 'f3', title: 'Cy Holm' }],
      linkProblems: { alone: [], together: [{ kind: 'parents', child: 'Bo Holm', parents: ['Di', 'Ed', 'Flo'], inTree: 0 }] },
    });
    fireEvent.click(screen.getByRole('radio', { name: 'A new person' }));
    expect(screen.getByText('The new person is linked to “Cy Holm”, who is already in the tree.')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.getByRole('alert').textContent).toBe('“Bo Holm” is linked to too many parents: “Di”, “Ed”, and “Flo”. Two at most can stay.');
    expect(submit().disabled).toBe(true);
  });
});
