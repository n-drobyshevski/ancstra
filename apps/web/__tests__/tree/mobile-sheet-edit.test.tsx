// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import React from 'react';
import type { TreeData } from '@ancstra/shared';
import treeMessages from '@/messages/en/tree.json';
import personsMessages from '@/messages/en/persons.json';
import commonMessages from '@/messages/en/common.json';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
const mutateAsync = vi.fn(async ({ personIds }: { personIds: string[] }) => ({ changed: personIds }));
vi.mock('@/lib/trpc/client', () => ({
  trpc: {
    useUtils: () => ({ treeGroups: { list: { invalidate: vi.fn() } } }),
    person: {
      setUnconfirmed: { useMutation: () => ({ mutateAsync: (input: { personIds: string[] }) => mutateAsync(input) }) },
      setRuledOut: { useMutation: () => ({ mutateAsync: vi.fn() }) },
    },
  },
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
const canEdit = { value: true };
vi.mock('@/components/auth/role-gate', () => ({
  RoleGate: ({ permission, children }: { permission: string; children: React.ReactNode }) =>
    permission === 'person:edit' && !canEdit.value ? null : <>{children}</>,
}));
vi.mock('@/components/person-create-dialog', () => ({ PersonCreateDialog: () => null }));
vi.mock('@/components/person-link-dialog', () => ({ PersonLinkDialog: () => null }));
vi.mock('@/components/event-create-dialog', () => ({ EventCreateDialog: () => null }));
vi.mock('@/components/photos/person-photos', () => ({ PersonPhotosSection: () => null }));
vi.mock('@/components/photos/person-portrait', () => ({ PersonPortrait: () => null }));
vi.mock('@/components/add-relative-menu', () => ({ AddRelativeMenu: ({ trigger }: { trigger: React.ReactNode }) => trigger }));

const savva = {
  id: 'p1', givenName: 'Savva', surname: 'Drobyshevsky', sex: 'M', isLiving: true,
  birthDate: null, birthPlace: null, deathDate: null, deathPlace: null, notes: null,
};
vi.mock('@/components/tree/detail-sections', async (orig) => ({
  ...(await orig<typeof import('@/components/tree/detail-sections')>()),
  usePersonDetail: () => ({ person: savva, events: [], citationCount: 0, isLoading: false, refresh: vi.fn() }),
  DetailSources: () => null,
}));

const { MobileDetailSheet } = await import('@/components/tree/mobile-detail-sheet');

const messages = { tree: treeMessages, persons: personsMessages, common: commonMessages };
const treeData = { persons: [savva], families: [], childLinks: [] } as unknown as TreeData;

beforeAll(() => {
  // Vaul measures and animates; jsdom has neither.
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as never;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
});
beforeEach(() => { canEdit.value = true; vi.unstubAllGlobals(); });

function renderSheet(setSnap = vi.fn()) {
  render(
    <NextIntlClientProvider locale="en" messages={messages} onError={() => {}}>
      <MobileDetailSheet
        person={savva as never}
        treeData={treeData}
        onClose={vi.fn()}
        onFocusNode={vi.fn()}
        onSeeOnTree={vi.fn()}
        snap={0.35}
        setSnap={setSnap}
      />
    </NextIntlClientProvider>,
  );
  return { setSnap };
}

describe('phone detail sheet: Edit', () => {
  it('Edit opens the sheet fully and makes the dates editable; saving PUTs the person', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { setSnap } = renderSheet();

    const edit = await screen.findByRole('button', { name: /edit/i, pressed: false });
    fireEvent.click(edit);
    expect(setSnap).toHaveBeenCalledWith(0.85);
    expect(screen.getByRole('button', { pressed: true })).toBeTruthy();

    // The empty birth date is now a tappable "add" field.
    const addBirth = screen.getAllByRole('button').find((b) => /birth/i.test(b.getAttribute('aria-label') ?? ''));
    expect(addBirth).toBeTruthy();
    fireEvent.click(addBirth!);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: '2015' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/persons/p1');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body as string)).toEqual({ birthDate: '2015', base: { birthDate: '' } });
  });

  it('Edit has a switch that marks someone as unconfirmed', async () => {
    renderSheet();
    expect(screen.queryByRole('switch')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: /edit/i, pressed: false }));
    const mark = screen.getByRole('switch', { name: /Unconfirmed/ });
    expect(mark.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(mark);
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ personIds: ['p1'], unconfirmed: true }));
  });

  it('keeps Full page reachable as an icon link', async () => {
    renderSheet();
    const link = await screen.findByRole('link', { name: /full page/i });
    expect(link.getAttribute('href')).toBe('/persons/p1?view=record');
  });

  it('shows no Edit button without edit permission', async () => {
    canEdit.value = false;
    renderSheet();
    await screen.findByRole('link', { name: /full page/i });
    expect(screen.queryByRole('button', { name: /^edit$/i })).toBeNull();
  });
});
