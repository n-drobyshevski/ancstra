// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render as renderBare, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import { ResearchLinksPanel } from '@/components/research/research-links-panel';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { toast } from 'sonner';
import research from '@/messages/en/research.json';
import settings from '@/messages/en/settings.json';

const render = (ui: ReactElement) =>
  renderBare(<NextIntlClientProvider locale="en" messages={{ research, settings }}>{ui}</NextIntlClientProvider>);

function mockLinks(canEdit: boolean, links: unknown[] = [], opts: { pins?: string[]; pinOk?: boolean } = {}) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith('/pins') && init?.method === 'PUT') {
      return new Response('{}', { status: opts.pinOk === false ? 500 : 200 });
    }
    return new Response(JSON.stringify({ links, canEdit, pins: opts.pins ?? [] }), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  cleanup();
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

// Region groups are collapsed by default; searching expands them.
async function search(q: string) {
  const input = await screen.findByLabelText('Search the list of sites');
  fireEvent.change(input, { target: { value: q } });
}
async function findLink(name: string) {
  await search(name);
  return (await screen.findByText(name)).closest('a')!;
}

describe('<ResearchLinksPanel />', () => {
  it('shows "Add link" only when canEdit', async () => {
    mockLinks(true);
    const { unmount } = render(<ResearchLinksPanel />);
    expect(await screen.findByRole('button', { name: /add link/i })).toBeDefined();
    unmount();

    mockLinks(false);
    render(<ResearchLinksPanel />);
    await waitFor(() => expect(screen.queryByText(/Loading your links/)).toBeNull());
    expect(screen.queryByRole('button', { name: /add link/i })).toBeNull();
  });

  it('opens the add dialog', async () => {
    mockLinks(true);
    render(<ResearchLinksPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /add link/i }));
    expect(await screen.findByRole('dialog')).toBeDefined();
  });

  it('opens built-in links in a new tab; living persons get home URLs and no summary', async () => {
    mockLinks(false);
    render(<ResearchLinksPanel context={{ given: 'Ivan', surname: 'Ivanov' }} isLiving />);
    const google = await findLink('Google');
    expect(google.getAttribute('target')).toBe('_blank');
    expect(google.getAttribute('rel')).toContain('noopener');
    expect(google.getAttribute('href')).toBe('https://www.google.com/');
    expect(google.textContent).not.toContain('Filled in');
    expect(screen.queryByText(/the link opens with/)).toBeNull();
    expect(screen.getByText(/may be living/)).toBeDefined();
  });

  it('fills the person context, says with what, and marks the link', async () => {
    mockLinks(false);
    render(<ResearchLinksPanel context={{ given: 'Ivan', surname: 'Ivanov', birthYear: 1890 }} />);
    const google = await findLink('Google');
    expect(google.getAttribute('href')).toContain('Ivan');
    expect(screen.getByText(/the link opens with/).textContent).toMatch(/Ivan Ivanov.*1890/);
    expect(google.textContent).toContain('Filled in');
  });

  it('home-page-only links get no badge even with context', async () => {
    mockLinks(false);
    render(<ResearchLinksPanel context={{ given: 'Ivan', surname: 'Ivanov' }} />);
    const niab = await findLink('National Historical Archives of Belarus (НИАБ)');
    expect(niab.textContent).not.toContain('Filled in');
  });

  it('hub: no Filled in badge, Cyrillic search works, empty result offers Clear', async () => {
    mockLinks(false);
    render(<ResearchLinksPanel />);
    await search('мемор');
    expect(await screen.findByText('ОБД Мемориал')).toBeDefined();
    expect(screen.queryByText('Filled in')).toBeNull();
    await search('zzzz');
    expect(await screen.findByText('No site matches.')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect((screen.getByLabelText('Search the list of sites') as HTMLInputElement).value).toBe('');
  });

  it('pinning calls the API, updates the toggle and leaves localStorage alone', async () => {
    const fetchMock = mockLinks(false);
    render(<ResearchLinksPanel />);
    expect(await screen.findByText(/Pin the sites you use most/)).toBeDefined();
    await search('Bing');
    fireEvent.click(await screen.findByRole('button', { name: 'Pin Bing' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Pin Bing' }).getAttribute('aria-pressed')).toBe('true'),
    );
    const put = fetchMock.mock.calls.find(([u, i]) => String(u).endsWith('/pins') && i?.method === 'PUT')!;
    expect(JSON.parse(put[1]!.body as string)).toEqual({ key: 'builtin:bing', pinned: true });
    expect(localStorage.getItem('ancstra:research-link-usage')).toBeNull();
  });

  it('server pins appear in "Your sites" on load', async () => {
    mockLinks(false, [], { pins: ['builtin:bing'] });
    render(<ResearchLinksPanel />);
    const yours = (await screen.findByText('Your sites')).parentElement!;
    await waitFor(() => expect(yours.textContent).toContain('Bing'));
    expect(screen.getByRole('button', { name: 'Pin Bing' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('reverts an optimistic pin and toasts when the API fails', async () => {
    mockLinks(false, [], { pinOk: false });
    render(<ResearchLinksPanel />);
    await search('Bing');
    fireEvent.click(await screen.findByRole('button', { name: 'Pin Bing' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Couldn't save pin"));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Pin Bing' }).getAttribute('aria-pressed')).toBe('false'),
    );
  });
});
