/** GET /api/research/search with the SearXNG server mocked. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth/api-guard', () => ({
  withAuth: vi.fn(),
  handleAuthError: (err: unknown) => { throw err; },
}));

import { GET } from '@/app/api/research/search/route';
import { withAuth } from '@/lib/auth/api-guard';
import { openTestFamilyDb, type TestFamilyDb } from '../../../helpers/family-db';

let t: TestFamilyDb;
const asked: string[] = [];
let engines: string[] = [];
let answer: () => Response;
const hits = (...urls: string[]) => () => Response.json({ results: urls.map((url) => ({ url, title: url, content: '' })), unresponsive_engines: [] });

beforeEach(async () => {
  t = await openTestFamilyDb();
  await t.person('p', 'Пётр', 'Вербицкий');
  await t.item('saved', 'Книга', 'http://www.example.org/book/');
  vi.mocked(withAuth).mockResolvedValue({ familyDb: t.db, centralDb: {}, ctx: { userId: 'u', familyId: 'f' } } as never);
  vi.stubEnv('SEARXNG_URL', 'http://searx.test');
  asked.length = 0;
  answer = hits('https://example.org/book', 'https://example.org/new');
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const params = new URL(String(input instanceof Request ? input.url : input)).searchParams;
    asked.push(params.get('q')!);
    engines = params.get('engines')!.split(',');
    return answer();
  }));
});
afterEach(() => { t.close(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const search = async (params: Record<string, string>) => {
  const res = await GET(new Request(`http://localhost/?${new URLSearchParams(params)}`));
  return { status: res.status, text: await res.text() };
};
const stream = async (params: Record<string, string>) =>
  (await search({ stream: '1', ...params })).text.trim().split('\n').map((l) => JSON.parse(l));

describe('GET /api/research/search', () => {
  it('quotes a surname of the tree, shows the words it sent, and marks saved pages', async () => {
    const [start, found, done] = await stream({ q: 'Вербицкий Любча' });
    expect(asked).toEqual(['"Вербицкий" Любча']);
    expect(start).toEqual({ type: 'start', providers: [{ id: 'web_search', query: '"Вербицкий" Любча' }] });
    expect(found.results).toHaveLength(2);
    expect(found.saved).toEqual({ 'https://example.org/book': 'saved' });
    expect(done).toEqual({ type: 'done' });
  });

  it('sends the forum only the surname', async () => {
    answer = hits('https://forum.vgd.ru/1/2/', 'https://example.org/elsewhere');
    const [start, found] = await stream({ q: 'Вербицкий Новогрудок', providers: 'domain_search' });
    expect(start.providers).toEqual([{ id: 'domain_search', query: '"Вербицкий"' }]);
    expect(asked[0]).toBe('"Вербицкий" site:forum.vgd.ru');
    expect(found.results.map((r: { url: string }) => r.url)).toEqual(['https://forum.vgd.ru/1/2/']);
  });

  it('says that the engines refused instead of "nothing found"', async () => {
    answer = () => Response.json({ results: [], unresponsive_engines: engines.map((e) => [e, 'CAPTCHA']) });
    expect((await stream({ q: 'Вербицкий Минск' }))[1]).toMatchObject({ type: 'provider', status: 'error', results: [] });
  });

  it('needs words to search for', async () => {
    expect((await search({ q: '  ' })).status).toBe(400);
  });
});
