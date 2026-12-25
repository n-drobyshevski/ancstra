// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PendingInvites } from '@/components/members/pending-invites';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/auth/role-badge', () => ({ RoleBadge: ({ role }: { role: string }) => <span>{role}</span> }));

const writeText = vi.fn(async (_text: string) => {});

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      new Response(
        JSON.stringify([
          {
            id: 'inv-1',
            familyId: 'fam-1',
            email: null,
            role: 'editor',
            token: 'tok123',
            expiresAt: '2099-01-01T00:00:00Z',
            createdAt: '2026-12-01T00:00:00Z',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ),
  );
});

describe('<PendingInvites> copy link', () => {
  it('copies a /join?token= link, the route the app serves', async () => {
    render(<PendingInvites familyId="fam-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /copy invite link/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const link = writeText.mock.calls[0][0];
    expect(link).toBe(`${window.location.origin}/join?token=tok123`);
    expect(link).not.toMatch(/\/invite\//);
  });
});

describe('<PendingInvites> server data', () => {
  const invite = (id: string, token: string) => ({
    id, familyId: 'fam-1', email: null, role: 'editor', token,
    expiresAt: '2099-01-01T00:00:00Z', createdAt: '2026-12-01T00:00:00Z',
  });

  it('renders the server list without fetching, then takes a refreshed list', () => {
    const first = [invite('inv-1', 'tok1')];
    const { rerender } = render(<PendingInvites familyId="fam-1" initialInvitations={first} />);
    expect(screen.getAllByRole('button', { name: /copy invite link/i })).toHaveLength(1);
    expect(fetch).not.toHaveBeenCalled();

    // router.refresh() after a new invite re-renders the page with a new list.
    rerender(<PendingInvites familyId="fam-1" initialInvitations={[...first, invite('inv-2', 'tok2')]} />);
    expect(screen.getAllByRole('button', { name: /copy invite link/i })).toHaveLength(2);
    expect(fetch).not.toHaveBeenCalled();
  });
});
