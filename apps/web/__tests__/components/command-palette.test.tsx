// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import React from 'react';
import commonMessages from '@/messages/en/common.json';
import { installMatchMediaMock } from '../helpers/match-media-mock';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/dashboard',
}));

vi.mock('@/lib/tree/person-detail-cache', () => ({
  personDetailCache: { prefetch: vi.fn() },
}));

import { CommandPalette } from '@/components/command-palette';

const messages = { common: commonMessages };

function renderPalette() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CommandPalette />
    </NextIntlClientProvider>,
  );
}

function mockSearch(persons: unknown[]) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ persons }),
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function openAndType(text: string) {
  fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
  const input = await screen.findByPlaceholderText(
    commonMessages.commandPalette.placeholder,
  );
  fireEvent.change(input, { target: { value: text } });
}

describe('CommandPalette', () => {
  beforeEach(() => {
    installMatchMediaMock(1280);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders a person returned by the API for a Cyrillic query', async () => {
    const fetchMock = mockSearch([
      { id: 'a1b2c3d4-0000-4000-8000-000000000001', givenName: 'Петр', surname: 'Дробышевский', sex: 'M', birthDate: null },
    ]);
    renderPalette();
    await openAndType('Петр');

    expect(await screen.findByText('Петр Дробышевский')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/search?q=${encodeURIComponent('Петр')}&limit=8`,
    );
    expect(screen.queryByText(commonMessages.commandPalette.noResults)).toBeNull();
  });

  it('shows the empty message when nothing matches', async () => {
    mockSearch([]);
    renderPalette();
    await openAndType('zzzzqq');

    await waitFor(() => {
      expect(screen.getByText(commonMessages.commandPalette.noResults)).toBeTruthy();
    });
  });
});
