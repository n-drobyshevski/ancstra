// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import factsheet from '@/messages/en/factsheet.json';
import inbox from '@/messages/en/inbox.json';
import rubric from '@/messages/en/rubric.json';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
const match = { personId: 'p9', givenName: 'Ada', surname: 'Holm', score: 0.9, matchedFields: ['name'] };
vi.mock('@/lib/research/factsheet-client', async (original) => ({
  ...(await original<typeof import('@/lib/research/factsheet-client')>()),
  useFactsheetConflicts: () => ({ conflicts: [], isLoading: false, error: null, refetch: vi.fn() }),
  useFactsheetCluster: () => ({ membership: { kind: 'no' }, clusterMembers: [], clusterEdgeCount: { families: 0, children: 0 }, refetch: vi.fn() }),
  useFactsheetDuplicates: () => ({ matches: [match], isLoading: false }),
}));

import { FactsheetDetail } from '@/components/research/factsheets/factsheet-detail';
import type { FactsheetDetail as Detail } from '@/lib/research/factsheet-client';

const scrollIntoView = vi.fn();
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  Element.prototype.scrollIntoView = scrollIntoView;
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const sheet = (id: string, notes: string) =>
  ({ id, title: `Sheet ${id}`, status: 'ready', entityType: 'person', notes, facts: [{ id: `fact-${id}`, factType: 'name', factValue: id, confidence: 'medium' }], links: [] }) as unknown as Detail;
const page = (detail: Detail) => (
  <NextIntlClientProvider locale="en" messages={{ factsheet, inbox, rubric }}>
    <FactsheetDetail detail={detail} allFactsheets={[]} researchItemTitles={new Map()} onDataChanged={vi.fn()} onSelectFactsheet={vi.fn()} />
  </NextIntlClientProvider>
);

describe('FactsheetDetail', () => {
  it('opens the promote section from the button at the top and moves focus there', async () => {
    render(page(sheet('a', '')));
    const section = screen.getByRole('button', { name: /Create a person from this hypothesis/ });
    expect(section.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Promote to Tree' }));
    expect(section.getAttribute('aria-expanded')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(section));
    expect(scrollIntoView).toHaveBeenCalled();
  });

  it('starts fresh when another factsheet is selected', () => {
    const { rerender } = render(page(sheet('a', 'notes of a')));
    fireEvent.click(screen.getByRole('button', { name: 'Promote to Tree' }));
    fireEvent.click(screen.getByRole('button', { name: 'Check for Matches' }));
    fireEvent.click(screen.getByRole('button', { name: 'Merge into this' }));
    expect(screen.getByText(/Will merge facts into Ada Holm/)).toBeTruthy();

    rerender(page(sheet('b', 'notes of b')));
    expect(screen.getByDisplayValue('notes of b')).toBeTruthy();
    expect(screen.queryByText(/Will merge facts into/)).toBeNull();
  });
});
