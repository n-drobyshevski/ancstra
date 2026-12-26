import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';

vi.mock('@/lib/auth/api-guard', () => ({
  withAuth: vi.fn(),
  logAndInvalidate: vi.fn(),
  handleAuthError: (err: unknown) => { throw err; },
}));
vi.mock('@/lib/research/active-thread-server', () => ({ getActiveThreadIdFromCookies: vi.fn(async () => null) }));
vi.mock('next/cache', () => ({ revalidateTag: vi.fn() }));

import { POST } from '@/app/api/research/factsheets/[id]/relationship/route';
import { POST as batch } from '@/app/api/research/factsheets/batch/route';
import { GET as spare } from '@/app/api/research/facts/spare/route';
import { withAuth } from '@/lib/auth/api-guard';
import { openTestFamilyDb, type TestFamilyDb } from '../../../helpers/family-db';

let t: TestFamilyDb;
beforeEach(async () => {
  t = await openTestFamilyDb();
  vi.mocked(withAuth).mockResolvedValue({ familyDb: t.db, centralDb: {}, ctx: { userId: 'u', familyId: 'f' } } as never);
  await t.person('dad');
  await t.person('son');
  await t.proposal('ask', 'dad', 'son');
});
afterEach(() => t.close());

const post = (body: unknown) => new Request('http://localhost/', { method: 'POST', body: JSON.stringify(body) });
const decide = async (decision: string, id = 'ask') => {
  const res = await POST(post({ decision }), { params: Promise.resolve({ id }) });
  return { status: res.status, body: await res.json() };
};
const parents = () => t.db.all<{ parent: string }>(sql`
  SELECT coalesce(f.partner1_id, f.partner2_id) AS parent FROM children c JOIN families f ON f.id = c.family_id WHERE c.person_id = 'son'`);
const status = async (id: string) => (await t.db.all<{ status: string }>(sql`SELECT status FROM factsheets WHERE id = ${id}`))[0]!.status;

describe('POST /api/research/factsheets/:id/relationship', () => {
  it('adds an accepted relationship to the tree, once', async () => {
    expect(await decide('accept')).toMatchObject({ status: 200, body: { added: true } });
    expect(await parents()).toEqual([{ parent: 'dad' }]);
    expect(await decide('accept')).toMatchObject({ status: 409, body: { code: 'closed' } });
    expect(await parents()).toHaveLength(1);
  });

  it('asks for the permission to change the tree only when accepting', async () => {
    await decide('decline');
    expect(withAuth).toHaveBeenLastCalledWith('ai:research', expect.anything());
    await decide('reopen');
    await decide('accept');
    expect(withAuth).toHaveBeenLastCalledWith('family:create', expect.anything());
  });

  it('declines and reopens without touching the tree', async () => {
    await decide('decline');
    expect(await status('ask')).toBe('dismissed');
    await decide('reopen');
    expect(await status('ask')).toBe('draft');
    expect(await parents()).toEqual([]);
  });

  it('refuses a circle and a person who left the tree, and keeps the proposal open', async () => {
    await decide('accept');
    await t.proposal('circle', 'son', 'dad');
    expect(await decide('accept', 'circle')).toMatchObject({ status: 409, body: { code: 'cycle' } });
    await t.person('gone', 'Gone', 'Testov', { deleted: true });
    await t.proposal('late', 'gone', 'son');
    expect(await decide('accept', 'late')).toMatchObject({ status: 409, body: { code: 'person_missing' } });
    expect([await status('circle'), await status('late')]).toEqual(['draft', 'draft']);
  });

  it('answers 404 for a factsheet about a person and 400 for another word', async () => {
    await t.sheet('fs');
    for (const d of ['accept', 'decline']) expect((await decide(d, 'fs')).status).toBe(404);
    expect((await decide('merge')).status).toBe(400);
  });
});

it('dismisses open factsheets together and leaves the ones in the tree', async () => {
  await t.sheet('a', { status: 'draft' });
  await t.sheet('b');
  await t.sheet('c', { status: 'promoted' });
  const res = await batch(post({ action: 'dismiss', factsheetIds: ['a', 'b', 'c', 'nope'] }));
  expect((await res.json() as { dismissed: string[] }).dismissed.sort()).toEqual(['a', 'b']);
  expect([await status('a'), await status('c')]).toEqual(['dismissed', 'promoted']);
});

it('lists facts that are on no factsheet', async () => {
  await t.fact('free', 'residence', 'Minsk', { person: 'son' });
  const res = await spare(new Request('http://localhost/'));
  expect(((await res.json()) as { facts: Array<{ id: string }> }).facts.map((f) => f.id)).toEqual(['free']);
});
