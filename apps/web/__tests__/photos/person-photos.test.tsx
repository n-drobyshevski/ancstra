// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import personsMessages from '@/messages/en/persons.json';
import type { PersonPhoto } from '@/lib/photos/service';

const permissions = new Set<string>();
vi.mock('@/lib/auth/use-has-permission', () => ({ useHasPermission: (p: string) => permissions.has(p) }));
const toastError = vi.fn();
vi.mock('sonner', () => ({ toast: { error: toastError } }));

const list: { data: PersonPhoto[] | undefined; isPending: boolean; isError: boolean } = { data: [], isPending: false, isError: false };
const mutate = { setPortrait: vi.fn(), setCaption: vi.fn(), delete: vi.fn() };
const invalidate = vi.fn(async () => undefined);
const mutation = (fn: unknown) => ({ useMutation: () => ({ mutate: fn, isPending: false }) });
vi.mock('@/lib/trpc/client', () => ({
  trpc: {
    useUtils: () => ({ photos: { list: { invalidate } } }),
    photos: {
      list: { useQuery: () => ({ ...list, refetch: vi.fn() }) },
      setPortrait: mutation(mutate.setPortrait),
      setCaption: mutation(mutate.setCaption),
      delete: mutation(mutate.delete),
    },
  },
}));

const { PersonPhotosCard, PersonPhotosSection } = await import('@/components/photos/person-photos');

const photo = (id: string, caption: string | null = null): PersonPhoto => ({ id, width: 40, height: 30, caption, createdAt: '2026-01-01' });
const show = (ui: React.ReactNode) =>
  render(<NextIntlClientProvider locale="en" messages={{ persons: personsMessages }}>{ui}</NextIntlClientProvider>);
const person = { personId: 'p1', personName: 'Anna Smith' };

beforeEach(() => {
  permissions.clear();
  for (const p of ['media:upload', 'media:delete']) permissions.add(p);
  Object.assign(list, { data: [photo('a'), photo('b', 'On the porch')], isPending: false, isError: false });
  vi.clearAllMocks();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('photo section', () => {
  it('is left out for someone who can only look when there is nothing to see', () => {
    permissions.clear();
    list.data = [];
    expect(show(<PersonPhotosCard {...person} />).container.innerHTML).toBe('');
  });

  it('shows photos without controls to someone who can only look', () => {
    permissions.clear();
    show(<PersonPhotosCard {...person} />);
    expect(screen.queryByRole('button', { name: 'Add photos' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open photo: On the porch' }));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /main photo|delete/i })).toBeNull();
  });

  it('offers adding in the tree panel only in edit mode', () => {
    list.data = [];
    const { container, rerender } = show(<PersonPhotosSection {...person} editMode={false} />);
    expect(container.innerHTML).toBe('');
    rerender(<NextIntlClientProvider locale="en" messages={{ persons: personsMessages }}><PersonPhotosSection {...person} editMode /></NextIntlClientProvider>);
    expect(screen.getByRole('button', { name: 'Add photos' })).toBeTruthy();
  });

  it('uploads every chosen file and names the one that failed', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{}', { status: 201 }))
      .mockResolvedValueOnce(new Response('{"code":"unreadable"}', { status: 415 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('createImageBitmap', async () => { throw new Error('cannot decode'); });
    const { container } = show(<PersonPhotosCard {...person} />);
    const files = [new File(['1'], 'good.jpg'), new File(['2'], 'bad.jpg')];
    fireEvent.change(container.querySelector('input[type=file]')!, { target: { files } });
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/persons/p1/photos', '/api/persons/p1/photos']);
    expect(toastError.mock.calls).toEqual([["Couldn't read bad.jpg. Use JPEG, PNG, WebP or TIFF."]]);
    expect(invalidate).toHaveBeenCalledTimes(1);
  });
});

describe('photo viewer', () => {
  it('moves with the arrow keys and keeps Delete from the tree behind it', () => {
    const behind = vi.fn();
    window.addEventListener('keydown', behind);
    show(<PersonPhotosCard {...person} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open photo 1 of 2' }));
    const dialog = screen.getByRole('dialog');
    expect(screen.getByText('1 of 2')).toBeTruthy();
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    expect(screen.getByText('2 of 2')).toBeTruthy();
    for (const key of ['Delete', 'Backspace']) fireEvent.keyDown(dialog, { key });
    expect(behind).not.toHaveBeenCalled();
    window.removeEventListener('keydown', behind);
  });

  it('saves a caption, chooses the main photo, and deletes after asking', () => {
    show(<PersonPhotosCard {...person} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open photo: On the porch' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Caption' }), { target: { value: 'By the gate' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(mutate.setCaption).toHaveBeenCalledWith({ photoId: 'b', caption: 'By the gate' });
    fireEvent.click(screen.getByRole('button', { name: 'Use as main photo' }));
    expect(mutate.setPortrait).toHaveBeenCalledWith({ personId: 'p1', photoId: 'b' });

    fireEvent.click(screen.getByRole('button', { name: 'Delete photo' }));
    expect(mutate.delete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete photo' }));
    expect(mutate.delete).toHaveBeenCalledWith({ photoId: 'b' });
    expect(screen.getByText('1 of 2')).toBeTruthy();
  });
});
