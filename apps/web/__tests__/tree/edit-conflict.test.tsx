// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import React from 'react';
import type { Person } from '@ancstra/shared';
import treeMessages from '@/messages/en/tree.json';
import personsMessages from '@/messages/en/persons.json';
import commonMessages from '@/messages/en/common.json';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
const toastError = vi.fn();
vi.mock('sonner', () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: vi.fn() } }));
vi.mock('@/lib/trpc/client', () => ({
  trpc: {
    useUtils: () => ({ treeGroups: { list: { invalidate: vi.fn() } } }),
    person: { setUnconfirmed: { useMutation: () => ({ mutateAsync: vi.fn() }) }, setRuledOut: { useMutation: () => ({ mutateAsync: vi.fn() }) } },
  },
}));
vi.mock('@/components/photos/person-photos', () => ({ PersonPhotosCard: () => null }));

const { useInlineEdit, DetailVitalInfo, DetailNotes } = await import('@/components/tree/detail-edit');
const { RecordTab } = await import('@/components/research/record/record-tab');
const { __resetCacheForTests, personDetailCache } = await import('@/lib/tree/person-detail-cache');

const anna = {
  id: 'p1', givenName: 'Anna', surname: 'Testova', sex: 'F', isLiving: false, birthDate: '1850', birthPlace: null,
  deathDate: null, deathPlace: null, notes: 'old note', spouses: [], parents: [], children: [], siblings: [], events: [],
};
beforeAll(() => {
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as never;
});

type Answer = [status: number, body: unknown];
let answers: Answer[];
let sent: Array<Record<string, unknown>>;
beforeEach(() => {
  answers = []; sent = [];
  __resetCacheForTests(); refresh.mockClear(); toastError.mockClear();
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(init.body as string));
    const [status, body] = answers.shift() ?? [200, anna];
    return new Response(JSON.stringify(body), { status });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const conflict = (fields: string[], over: object): Answer => [409, { error: 'Conflict', fields, current: { ...anna, ...over } }];
const wrap = (ui: React.ReactNode) => (
  <NextIntlClientProvider locale="en" messages={{ tree: treeMessages, persons: personsMessages, common: commonMessages }} onError={() => {}}>{ui}</NextIntlClientProvider>
);

function Panel({ person = anna, onSaved = () => {} }: { person?: typeof anna; onSaved?: () => void }) {
  const editState = useInlineEdit(person.id, onSaved);
  return (
    <>
      <button onClick={editState.toggleEdit}>toggle</button>
      <DetailVitalInfo fullPerson={person as unknown as Person} isLoading={false} editState={editState} />
      <DetailNotes notes={person.notes} isLoading={false} editState={editState} />
    </>
  );
}

describe('inline edit when someone else changed the field', () => {
  const editBirthDate = (value: string) => {
    fireEvent.click(screen.getByText('toggle'));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Birth date' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value } });
  };

  it('keeps what was typed and shows the other value; "Keep mine" saves over it', async () => {
    answers = [conflict(['birthDate'], { birthDate: '1851' })];
    render(wrap(<Panel />));
    editBirthDate('1852');
    fireEvent.blur(screen.getByRole('textbox'));
    expect((await screen.findByRole('alert')).textContent).toContain('changed to “1851”');
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('1852');
    // Leaving the field again is not a decision.
    fireEvent.blur(screen.getByRole('textbox'));
    expect(sent).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Keep mine' }));
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    expect(sent).toEqual([
      { birthDate: '1852', base: { birthDate: '1850' } },
      { birthDate: '1852', base: { birthDate: '1851' } },
    ]);
  });

  it('"Use theirs" closes the field and sends nothing', async () => {
    answers = [conflict(['birthDate'], { birthDate: '' })];
    const seen = vi.fn();
    personDetailCache.subscribe('p1', () => seen(personDetailCache.read('p1')?.entry.data?.birthDate));
    render(wrap(<Panel />));
    editBirthDate('1852');
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect((await screen.findByRole('alert')).textContent).toContain('cleared while you were editing');
    fireEvent.click(screen.getByRole('button', { name: 'Use theirs' }));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(sent).toHaveLength(1);
    // The panel reads the other person's value from the cache.
    expect(seen).toHaveBeenLastCalledWith('');
  });

  it('reopens the field when "Done" closed it before the answer came', async () => {
    answers = [conflict(['notes'], { notes: 'their note' })];
    render(wrap(<Panel />));
    fireEvent.click(screen.getByText('toggle'));
    fireEvent.click(screen.getByRole('button', { name: 'old note' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'my long note' } });
    fireEvent.blur(screen.getByRole('textbox'));
    fireEvent.click(screen.getByText('toggle'));
    await screen.findByRole('alert');
    expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('my long note');
  });

  it('says so when the panel was closed before the answer came', async () => {
    answers = [conflict(['birthDate'], { birthDate: '1851' })];
    const { unmount } = render(wrap(<Panel />));
    editBirthDate('1852');
    fireEvent.blur(screen.getByRole('textbox'));
    unmount();
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastError.mock.calls[0][0]).toBe('“1852” was not saved. This was changed to “1851” while you were editing.');
  });

  it('leaves a second field open when the first one finishes saving', async () => {
    render(wrap(<Panel />));
    editBirthDate('1852');
    fireEvent.blur(screen.getByRole('textbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Add Birth place' }));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(screen.getByRole('textbox', { name: 'Birth place' })).toBeTruthy();
  });

  it('sends the sex it started from', async () => {
    answers = [conflict(['sex'], { sex: 'U' })];
    render(wrap(<Panel />));
    fireEvent.click(screen.getByText('toggle'));
    fireEvent.click(screen.getByRole('radio', { name: 'Male' }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(sent).toEqual([{ sex: 'M', base: { sex: 'F' } }]);
    expect(toastError.mock.calls[0][0]).toContain('Unknown');
  });
});

describe('record form', () => {
  const field = (id: string) => document.getElementById(id) as HTMLInputElement;
  const open = () => {
    render(wrap(<RecordTab person={anna as never} />));
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  };
  const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

  it('sends only what changed, and can clear a field', async () => {
    open();
    fireEvent.change(field('notes'), { target: { value: '' } });
    fireEvent.change(field('birthPlace'), { target: { value: 'Oldtown' } });
    save();
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sent).toEqual([{ notes: '', birthPlace: 'Oldtown', base: { notes: 'old note', birthPlace: '' } }]);
  });

  it('marks someone as unconfirmed with the rest of the form', async () => {
    open();
    fireEvent.click(screen.getByRole('switch', { name: /Unconfirmed/ }));
    save();
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sent).toEqual([{ unconfirmed: true, base: { unconfirmed: false } }]);
  });

  it('marks a field someone else changed; saving again keeps this user’s value', async () => {
    answers = [conflict(['birthDate'], { birthDate: '1851' })];
    open();
    fireEvent.change(field('birthDate'), { target: { value: '1852' } });
    fireEvent.change(field('notes'), { target: { value: 'new note' } });
    save();
    await screen.findByText(/changed to “1851” while you were editing/);
    expect(field('birthDate').value).toBe('1852');
    expect(field('birthDate').getAttribute('aria-describedby')).toBe('birthDate-conflict');
    expect(document.activeElement).toBe(field('birthDate'));
    save();
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sent[1]).toEqual({ birthDate: '1852', notes: 'new note', base: { birthDate: '1851', notes: 'old note' } });
  });

  it('sends nothing when nothing changed, and Cancel drops what was typed', async () => {
    open();
    save();
    expect(sent).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(field('notes'), { target: { value: 'draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(field('notes').value).toBe('old note');
  });
});
