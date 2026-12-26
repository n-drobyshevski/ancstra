// @vitest-environment jsdom
/** What each promote button sends. The server refuses a request without a reason. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { ReactFlowProvider } from '@xyflow/react';
import treeMessages from '@/messages/en/tree.json';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const match = { personId: 'p9', givenName: 'Ada', surname: 'Holm', score: 0.9, matchedFields: ['name'] };
vi.mock('@/lib/research/factsheet-client', async (original) => ({
  ...(await original<typeof import('@/lib/research/factsheet-client')>()),
  useFactsheetDetail: () => ({ detail: { id: 'f1', title: 'Ada Holm', status: 'ready', facts: [], links: [{ id: 'l1' }] }, isLoading: false }),
  useFactsheetDuplicates: () => ({ matches: [match], isLoading: false }),
}));

import { DraftFactsheetNode } from '@/components/tree/draft-factsheet-node';
import { FamilyPromoteModal } from '@/components/research/factsheets/family-promote-modal';
import { FactsheetPromote } from '@/components/research/factsheets/factsheet-promote';
import type { FactsheetWithCounts } from '@/lib/research/factsheet-client';

const fetchMock = vi.fn();
const answer = (status: number, body: unknown) => fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));
const sent = () => fetchMock.mock.calls.map(([url, init]) => ({ url, ...JSON.parse(init.body) }));

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const sheet = (id: string, status: string) => ({ id, title: id, status, factCount: 1, conflictCount: 0 }) as unknown as FactsheetWithCounts;

describe('Promote Family Unit dialog', () => {
  it('sends the group once, with a reason, starting from someone not in the tree', async () => {
    answer(200, { personsCreated: 2 });
    const onPromoted = vi.fn();
    render(<FamilyPromoteModal open onClose={vi.fn()} onPromoted={onPromoted} factsheets={[sheet('f0', 'promoted'), sheet('f1', 'ready'), sheet('f2', 'ready')]} />);
    fireEvent.click(screen.getByRole('button', { name: /Promote 2 to Tree/ }));
    await waitFor(() => expect(onPromoted).toHaveBeenCalled());
    expect(sent()).toEqual([{ url: '/api/research/factsheets/f1/promote', mode: 'create', cluster: true, reason: expect.stringMatching(/\S/) }]);
    expect(toast.success).toHaveBeenCalledWith('Promoted 2 factsheets as family unit');
  });

  it('shows why the server refused', async () => {
    answer(422, { error: 'ClusterFamilyInvalid', message: '"Kid" is linked to 3 parents.' });
    render(<FamilyPromoteModal open onClose={vi.fn()} onPromoted={vi.fn()} factsheets={[sheet('f1', 'ready')]} />);
    fireEvent.click(screen.getByRole('button', { name: /Promote 1 to Tree/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('"Kid" is linked to 3 parents.'));
  });
});

describe('draft card on the tree', () => {
  const show = (onPromoted: () => void) => render(
    <NextIntlClientProvider locale="en" messages={{ tree: treeMessages }}>
      <ReactFlowProvider><DraftFactsheetNode data={{ factsheetId: 'f1', onPromoted, onCancel: vi.fn() }} /></ReactFlowProvider>
    </NextIntlClientProvider>,
  );

  it('adds a linked factsheet with its family', async () => {
    answer(200, { personsCreated: 2 });
    const onPromoted = vi.fn();
    show(onPromoted);
    fireEvent.click(screen.getByRole('button', { name: 'Promote Family' }));
    await waitFor(() => expect(onPromoted).toHaveBeenCalled());
    expect(sent()).toEqual([{ url: '/api/research/factsheets/f1/promote', mode: 'create', cluster: true, reason: expect.stringMatching(/\S/) }]);
  });

  it('merges into the person it matched, without the family', async () => {
    answer(200, { mode: 'first', personId: 'p9' });
    const onPromoted = vi.fn();
    show(onPromoted);
    fireEvent.click(screen.getByRole('button', { name: 'Merge into this person' }));
    await waitFor(() => expect(onPromoted).toHaveBeenCalled());
    expect(sent()).toEqual([{ url: '/api/research/factsheets/f1/promote', mode: 'merge', mergeTargetPersonId: 'p9', reason: expect.stringMatching(/\S/) }]);
    expect(toast.success).toHaveBeenCalledWith('Merged into the person');
  });
});

describe('factsheet page', () => {
  it('merges only this factsheet, also when it has links', async () => {
    answer(200, { mode: 'first', personId: 'p9' });
    const onPromoted = vi.fn();
    render(
      <FactsheetPromote factsheetId="f1" factCount={1} unresolvedConflicts={[]} hasLinks onPromoted={onPromoted} onRequestClusterUnmerge={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Promote to Tree/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Check for Matches' }));
    fireEvent.click(screen.getByRole('button', { name: 'Merge into this' }));
    expect(screen.queryByText(/family unit/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Promote' }));
    await waitFor(() => expect(onPromoted).toHaveBeenCalled());
    expect(sent()).toEqual([expect.objectContaining({ mode: 'merge', mergeTargetPersonId: 'p9', cluster: false })]);
    expect(toast.success).toHaveBeenCalledWith('Merged into the person');
  });
});
