// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OnlinePerson, Position } from '@/lib/live/protocol';
import { join, moveTo, othersThan } from '@/lib/live/presence';

const requireAuthContext = vi.fn();
vi.mock('@/lib/auth/context', () => ({ requireAuthContext: (...a: unknown[]) => requireAuthContext(...a) }));
vi.mock('@/lib/auth/api-guard', async () => {
  const { NextResponse } = await import('next/server');
  return { handleAuthError: (e: Error) => NextResponse.json({ error: e.message }, { status: 403 }) };
});
const { POST } = await import('@/app/api/live/presence/route');

const user = (id: string) => ({ id, name: id.toUpperCase(), avatarUrl: null });
const at = (personId: string | null, field: Position['field'] = null): Position => ({ personId, field });
const summary = (people: OnlinePerson[]) => people.map((p) => [p.name, p.at.map((a) => [a.personId, a.field].filter(Boolean).join('.'))]);

const deaf = () => ({ onPeople: vi.fn(), onMotion: vi.fn() });

let family: string;
let run = 0;
beforeEach(() => {
  vi.useFakeTimers();
  family = `presence-${(run += 1)}`;
});
afterEach(() => {
  vi.useRealTimers();
});

describe('presence', () => {
  it('shows people to each other, never to themselves or another family', () => {
    const annaSees = vi.fn();
    const anna = { onPeople: annaSees, onMotion: vi.fn() };
    join(family, user('anna'), 't1', anna);
    expect(annaSees).not.toHaveBeenCalled();
    join(family, user('boris'), 't1', deaf());
    expect(annaSees).toHaveBeenCalledTimes(1);
    expect(moveTo(family, 'boris', 't1', at('p1', 'notes'))).toBe(true);
    expect(annaSees).toHaveBeenCalledTimes(2);
    expect(summary(othersThan(family, 'anna'))).toEqual([['BORIS', ['p1.notes']]]);
    expect(summary(othersThan(family, 'boris'))).toEqual([['ANNA', []]]);
    expect(othersThan('elsewhere', 'anna')).toEqual([]);
  });

  it('counts two tabs as one person in two places', () => {
    join(family, user('boris'), 't1', deaf());
    join(family, user('boris'), 't2', deaf());
    moveTo(family, 'boris', 't1', at('p1'));
    moveTo(family, 'boris', 't2', at('p2', 'birthDate'));
    expect(summary(othersThan(family, 'anna'))).toEqual([['BORIS', ['p1', 'p2.birthDate']]]);
  });

  it('gives everyone here a colour of their own and reuses it after they leave', () => {
    const color = (id: string) => othersThan(family, 'viewer').find((p) => p.userId === id)?.color;
    join(family, user('a'), 't', deaf());
    const { leave: leaveB } = join(family, user('b'), 't', deaf());
    join(family, user('b'), 't2', deaf()).leave();
    join(family, user('c'), 't', deaf());
    expect([color('a'), color('b'), color('c')]).toEqual([0, 1, 2]);
    leaveB();
    vi.advanceTimersByTime(5_000);
    join(family, user('d'), 't', deaf());
    expect([color('a'), color('c'), color('d')]).toEqual([0, 2, 1]);
  });

  it('a reconnecting tab stays, with its place; one that is gone leaves after a moment', () => {
    const annaSees = vi.fn();
    const anna = { onPeople: annaSees, onMotion: vi.fn() };
    join(family, user('anna'), 't', anna);
    const { leave } = join(family, user('boris'), 't', deaf());
    moveTo(family, 'boris', 't', at('p1'));
    leave();
    vi.advanceTimersByTime(2_000);
    const { leave: leaveAgain } = join(family, user('boris'), 't', deaf());
    vi.advanceTimersByTime(60_000);
    expect(summary(othersThan(family, 'anna'))).toEqual([['BORIS', ['p1']]]);
    // The old stream noticing late changes nothing.
    leave();
    vi.advanceTimersByTime(60_000);
    expect(othersThan(family, 'anna')).toHaveLength(1);
    leaveAgain();
    expect(othersThan(family, 'anna')).toHaveLength(1);
    annaSees.mockClear();
    vi.advanceTimersByTime(5_000);
    expect(othersThan(family, 'anna')).toEqual([]);
    expect(annaSees).toHaveBeenCalledTimes(1);
  });
});

describe('POST /api/live/presence', () => {
  const post = (body: unknown) => POST(new Request('http://test/api/live/presence', { method: 'POST', body: JSON.stringify(body) }));
  beforeEach(() => {
    requireAuthContext.mockResolvedValue({ familyId: family, userId: 'boris', role: 'viewer' });
  });

  it('moves the caller’s own tab', async () => {
    join(family, user('boris'), 'tab', deaf());
    expect((await post({ client: 'tab', personId: 'p1', field: 'notes' })).status).toBe(204);
    expect(summary(othersThan(family, 'anna'))).toEqual([['BORIS', ['p1.notes']]]);
    // A field means nothing without a person.
    await post({ client: 'tab', personId: null, field: 'notes' });
    expect(summary(othersThan(family, 'anna'))).toEqual([['BORIS', []]]);
  });

  it('cannot speak for someone else’s tab, or for a tab that isn’t connected', async () => {
    join(family, user('anna'), 'annas-tab', deaf());
    expect((await post({ client: 'annas-tab', personId: 'p1', field: null })).status).toBe(409);
    expect(summary(othersThan(family, 'x'))).toEqual([['ANNA', []]]);
  });

  it('accepts only known fields and sizes', async () => {
    join(family, user('boris'), 'tab', deaf());
    for (const body of [null, {}, { client: 'tab', personId: 'p1', field: 'password' }, { client: 'tab', personId: 'x'.repeat(65), field: null }, { client: 'tab', personId: { a: 1 }, field: null }]) {
      expect((await post(body)).status).toBe(400);
    }
  });
});
