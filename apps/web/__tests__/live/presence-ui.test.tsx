// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { LiveEvents } from '@/lib/live/connection';
import { STILL, type EditableFieldName, type Motion, type OnlinePerson, type TabMotion } from '@/lib/live/protocol';
import en from '@/messages/en/tree.json';
import ru from '@/messages/ru/tree.json';

vi.mock('@/hooks/use-experimental-features', () => ({ useExperimentalFeatures: () => ({ isEnabled: () => true }) }));
let events: LiveEvents;
vi.mock('@/lib/live/connection', () => ({
  LiveConnection: class {
    constructor(_cursor: string, e: LiveEvents) { events = e; }
    start() {}
    stop() {}
  },
}));

const { LiveUpdatesProvider, useAnnounce, useFollowed } = await import('@/components/tree/live-updates');
const { CardVisitors, FieldVisitors } = await import('@/components/tree/presence-marks');
const { PeopleOnline } = await import('@/components/tree/people-online');

const page = (ui: ReactNode, locale: 'en' | 'ru' = 'en') => (
  <NextIntlClientProvider locale={locale} messages={{ tree: locale === 'en' ? en : ru }}>
    <LiveUpdatesProvider cursor="x">{ui}</LiveUpdatesProvider>
  </NextIntlClientProvider>
);
const someone = (name: string, color: number, personId: string | null = null, field: EditableFieldName | null = null): OnlinePerson =>
  ({ userId: name, name, avatarUrl: null, color, at: personId ? [{ personId, field }] : [] });
const show = (...people: OnlinePerson[]) => act(() => events.onPeople(people));
const persons = [{ id: 'p1', givenName: 'Gleb', surname: 'Testov' }];

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('presence on the tree page', () => {
  it('tags the card someone has open, and nothing else', () => {
    const { container } = render(page(<><div data-testid="a"><CardVisitors personId="p1" /></div><div data-testid="b"><CardVisitors personId="p2" /></div></>));
    expect(container.textContent).toBe('');
    show(someone('Anna', 0, 'p1'), someone('Boris', 1, 'p1', 'notes'));
    // The one who is editing comes first, next to the pencil.
    expect(screen.getByTestId('a').textContent).toContain('Boris+1');
    expect(screen.getByTestId('a').textContent).toContain('is editing this person');
    // Exported pictures leave it out.
    expect(screen.getByTestId('a').firstElementChild?.hasAttribute('data-no-export')).toBe(true);
    expect(screen.getByTestId('b').textContent).toBe('');
  });

  it('names who is editing a field, in both languages', () => {
    const field = <FieldVisitors personId="p1" field="birthDate" />;
    const { unmount } = render(page(field));
    show(someone('Anna', 0, 'p1', 'notes'));
    expect(screen.queryByRole('status')).toBeNull();
    show(someone('Anna', 0, 'p1', 'birthDate'));
    expect(screen.getByRole('status').textContent).toBe('Anna is editing this');
    show(someone('Anna', 0, 'p1', 'birthDate'), someone('Boris', 1, 'p1', 'birthDate'));
    expect(screen.getByRole('status').textContent).toBe('Anna and Boris are editing this');
    unmount();
    render(page(field, 'ru'));
    show(someone('Анна', 0, 'p1', 'birthDate'));
    expect(screen.getByRole('status').textContent).toBe('Анна сейчас редактирует это поле');
  });

  it('lists who is here and takes the user to the person they have open', () => {
    const onJump = vi.fn();
    render(page(<PeopleOnline persons={persons} onJump={onJump} />));
    expect(screen.queryByRole('button')).toBeNull();
    show(someone('Anna', 0, 'p1', 'notes'), someone('Boris', 1, 'not-loaded'), someone('Vera', 2), someone('Dora', 3), someone('Egor', 4));
    const trigger = screen.getByRole('button', { name: '5 other people are here: Anna, Boris, Vera, Dora, Egor' });
    expect(trigger.textContent).toContain('+2');
    fireEvent.click(trigger);
    // A person this view hasn't loaded has no name to show and nowhere to go.
    expect(screen.getAllByText('On this tree')).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: /Anna\s*Editing Gleb Testov/ }));
    expect(onJump).toHaveBeenCalledWith('p1');
  });

  it('offers to follow people on the same layout, and says who follows you', () => {
    const followed = vi.fn();
    function Page() {
      followed(useFollowed()?.name ?? null);
      return <PeopleOnline persons={persons} onJump={() => {}} followOn="l1" />;
    }
    render(page(<Page />));
    act(() => events.onOpen({ missed: false, you: 'me' }));
    show(someone('Anna', 0), someone('Boris', 1), someone('Vera', 2));
    const at = (tab: number, userId: string, extra: Partial<Motion>) => ({ ...STILL, layoutId: 'l1', view: [0, 0, 9, 9] as const, tab, userId, ...extra }) as TabMotion;
    act(() => events.onMotion({ all: true, tabs: [at(1, 'Anna', {}), at(2, 'Boris', { layoutId: 'l2' }), at(3, 'Vera', { view: null, following: 'me' })] }));
    const list = () => fireEvent.click(screen.getByRole('button', { name: /3 other people are here/ }));
    list();
    expect(screen.queryByRole('button', { name: 'Follow Boris' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Follow Vera' })).toBeNull();
    expect(screen.getByText('Following you')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Follow Anna' }));
    expect(followed).toHaveBeenLastCalledWith('Anna');
    list();
    fireEvent.click(screen.getByRole('button', { name: 'Stop following Anna' }));
    expect(followed).toHaveBeenLastCalledWith(null);
  });

  it('tells the server what is open, and that it was closed', async () => {
    vi.useFakeTimers();
    const sent = () => vi.mocked(fetch).mock.calls.map(([, init]) => { const { personId, field } = JSON.parse(init!.body as string); return [personId, field]; });
    function Page({ person, field }: { person: string | null; field: EditableFieldName | null }) {
      useAnnounce('personId', person);
      useAnnounce('field', field);
      return null;
    }
    const { rerender } = render(page(<Page person="p1" field={null} />));
    act(() => events.onOpen({ missed: false, you: 'me' }));
    await vi.advanceTimersByTimeAsync(200);
    rerender(page(<Page person="p1" field="notes" />));
    await vi.advanceTimersByTimeAsync(200);
    rerender(page(<Page person="p2" field={null} />));
    await vi.advanceTimersByTimeAsync(200);
    rerender(page(<Page person={null} field={null} />));
    await vi.advanceTimersByTimeAsync(200);
    expect(sent()).toEqual([['p1', null], ['p1', 'notes'], ['p2', null], [null, null]]);
  });
});
