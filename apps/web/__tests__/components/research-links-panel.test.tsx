// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { ResearchLinksPanel } from '@/components/research/research-links-panel';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { toast } from 'sonner';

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
  const input = await screen.findByLabelText('Search research links');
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
    await waitFor(() => expect(screen.queryByText(/loading custom links/i)).toBeNull());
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
    expect(google.textContent).not.toContain('Prefilled');
    expect(screen.queryByText(/Searching for/)).toBeNull();
    expect(screen.getByText(/may be living/)).toBeDefined();
  });

  it('fills the person context and shows the summary and Prefilled badge', async () => {
    mockLinks(false);
    render(<ResearchLinksPanel context={{ given: 'Ivan', surname: 'Ivanov', birthYear: 1890 }} />);
    const google = await findLink('Google');
    expect(google.getAttribute('href')).toContain('Ivan');
    expect(screen.getByText(/Searching for/).textContent).toContain('Ivan Ivanov · b. 1890');
    expect(google.textContent).toContain('Prefilled');
  });

  it('home-page-only links get no badge even with context', async () => {
    mockLinks(false);
    render(<ResearchLinksPanel context={{ given: 'Ivan', surname: 'Ivanov' }} />);
    const niab = await findLink('National Historical Archives of Belarus (НИАБ)');
    expect(niab.textContent).not.toContain('Prefilled');
  });

  it('hub: no Prefilled badge, Cyrillic search works, empty result offers Clear search', async () => {
    mockLinks(false);
    render(<ResearchLinksPanel />);
    await search('мемор');
    expect(await screen.findByText('ОБД Мемориал')).toBeDefined();
    expect(screen.queryByText('Prefilled')).toBeNull();
    await search('zzzz');
    expect(await screen.findByText('No links match.')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect((screen.getByLabelText('Search research links') as HTMLInputElement).value).toBe('');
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

  it('server pins appear in "Your links" on load', async () => {
    mockLinks(false, [], { pins: ['builtin:bing'] });
    render(<ResearchLinksPanel />);
    const yours = (await screen.findByText('Your links')).parentElement!;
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
