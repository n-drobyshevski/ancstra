// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { ResearchLinksPanel } from '@/components/research/research-links-panel';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function mockLinks(canEdit: boolean, links: unknown[] = []) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ links, canEdit }), { status: 200 })),
  );
}

beforeEach(() => cleanup());
afterEach(() => vi.unstubAllGlobals());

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

  it('opens built-in links in a new tab; living persons get home URLs only', async () => {
    mockLinks(false);
    render(
      <ResearchLinksPanel context={{ given: 'Ivan', surname: 'Ivanov' }} isLiving />,
    );
    const google = (await screen.findByText('Google')).closest('a')!;
    expect(google.getAttribute('target')).toBe('_blank');
    expect(google.getAttribute('rel')).toContain('noopener');
    expect(google.getAttribute('href')).toBe('https://www.google.com/');
  });

  it('fills the person context for non-living persons', async () => {
    mockLinks(false);
    render(<ResearchLinksPanel context={{ given: 'Ivan', surname: 'Ivanov' }} />);
    const google = (await screen.findByText('Google')).closest('a')!;
    expect(google.getAttribute('href')).toContain('Ivan');
  });
});
