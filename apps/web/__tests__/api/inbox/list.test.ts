import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth/api-guard', () => ({
  withAuth: vi.fn(),
  handleAuthError: (err: unknown) => { throw err; },
}));

import { GET as getList } from '@/app/api/inbox/route';
import { GET as getCount } from '@/app/api/inbox/count/route';
import { withAuth } from '@/lib/auth/api-guard';
import { openTestFamilyDb, type TestFamilyDb } from '../../helpers/family-db';

interface Body { items: Array<{ type: string; threadId: string | null }>; counts: { total: number; byType: Record<string, number> }; hasMore: boolean }

let t: TestFamilyDb;
beforeEach(async () => {
  t = await openTestFamilyDb();
  vi.mocked(withAuth).mockResolvedValue({ familyDb: t.db } as never);
  await t.person('p1');
  await t.person('p2');
  await t.thread('t1');
  await t.sheet('draft', { status: 'draft', thread: 't1' });
  await t.sheet('ready');
  await t.proposal('ask', 'p1', 'p2', 'parent_name', { thread: 't1' });
  await t.fact('b1', 'birth_date', '1820', { person: 'p1' });
  await t.fact('b2', 'birth_date', '1822', { person: 'p1' });
  await t.hint('h1', 'p1', { name: 'P1' });
  await t.hint('h2', 'p1', { name: 'P1' });
  await t.hint('done', 'p1', { name: 'P1' }, { status: 'accepted' });
});
afterEach(() => t.close());

const read = async (route: typeof getList, query = ''): Promise<Body> => {
  const res = await route(new Request(`http://localhost/api/inbox?${query}`));
  expect(res.status).toBe(200);
  return res.json();
};
const BY_TYPE = { ai_proposal: 1, conflict: 1, factsheet_draft: 2, hint: 2 };

describe('GET /api/inbox', () => {
  it('returns items, counts and whether more follow', async () => {
    const body = await read(getList);
    expect(body.items).toHaveLength(6);
    expect(body.counts).toEqual({ total: 6, byType: BY_TYPE });
    expect(body.hasMore).toBe(false);
  });

  it('filters by several kinds and ignores unknown ones', async () => {
    const { items } = await read(getList, 'type=hint,conflict,nonsense');
    expect(items.map((i) => i.type).sort()).toEqual(['conflict', 'hint', 'hint']);
  });

  it('pages within the filter', async () => {
    expect(await read(getList, 'type=hint&limit=2')).toMatchObject({ hasMore: false });
    expect(await read(getList, 'type=hint&limit=1')).toMatchObject({ hasMore: true });
    expect((await read(getList, 'limit=10000')).items).toHaveLength(6);
  });

  it('threadId=untriaged leaves out what belongs to a thread', async () => {
    const { items } = await read(getList, 'threadId=untriaged');
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.threadId === null)).toBe(true);
  });
});

it('GET /api/inbox/count returns the counts alone', async () => {
  expect(await read(getCount)).toEqual({ counts: { total: 6, byType: BY_TYPE } });
});
