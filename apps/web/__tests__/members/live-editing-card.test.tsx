// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '@/messages/en/settings.json';

let handlers: { onSuccess: (saved: { on: boolean }) => void; onError: () => void };
const mutate = vi.fn();
vi.mock('@/lib/trpc/client', () => ({
  trpc: { family: { setLiveEditing: { useMutation: (h: typeof handlers) => { handlers = h; return { mutate, isPending: false }; } } } },
}));
const toast = { success: vi.fn(), error: vi.fn() };
vi.mock('sonner', () => ({ toast }));

const { LiveEditingCard } = await import('@/components/members/live-editing-card');

beforeEach(() => {
  vi.clearAllMocks();
  render(<NextIntlClientProvider locale="en" messages={{ settings: en }}><LiveEditingCard initialOn={false} /></NextIntlClientProvider>);
});
afterEach(cleanup);
const theSwitch = () => screen.getByRole('switch', { name: 'Live editing' });
const isOn = () => theSwitch().getAttribute('aria-checked') === 'true';

it('saves at once', () => {
  fireEvent.click(theSwitch());
  expect(mutate).toHaveBeenCalledWith({ on: true });
  act(() => handlers.onSuccess({ on: true }));
  expect(isOn()).toBe(true);
  expect(toast.success).toHaveBeenCalledWith('Live editing is on for the whole family');
});

it('goes back when saving fails', () => {
  fireEvent.click(theSwitch());
  act(() => handlers.onError());
  expect(isOn()).toBe(false);
  expect(toast.error).toHaveBeenCalled();
});
