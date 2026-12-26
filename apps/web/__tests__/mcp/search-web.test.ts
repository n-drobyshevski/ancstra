/** search_web through the real `/api/mcp` route, with the SearXNG server mocked. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { setupMcpFamily, insertPerson, seedToken, callTool } from './harness';
import { pageKey, queryKey } from '@/lib/mcp/tools/searches';

const mcp = setupMcpFamily({
  familyName: 'Testovas',
  tmpPrefix: 'ancstra-mcp-searchweb-',
  seed: async (db) => {
    await insertPerson(db, { id: 'p-karl', given: 'Karl', surname: 'Exampleson', birth: '1850', death: '1920' });
  },
});

/** Answers each request with what `rows` gives for its query; `null` means every engine refused. */
function stubSearxng(rows: (q: string) => string[] | null) {
  const asked: URLSearchParams[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    const params = new URL(url).searchParams;
    asked.push(params);
    const found = rows(params.get('q')!);
    return Response.json(found
      ? { results: found.map((u) => ({ url: u, title: u, content: 'text' })) }
      : { results: [], unresponsive_engines: params.get('engines')!.split(',').map((e) => [e, 'CAPTCHA']) });
  });
  return asked;
}

beforeEach(() => vi.stubEnv('SEARXNG_URL', 'http://searxng.test'));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('search_web', () => {
  it('merges the queries into one list and keeps "nothing found" apart from "could not ask"', async () => {
    stubSearxng((q) => (q === 'one' ? ['https://a.test/1', 'https://a.test/2'] : q === 'two' ? ['http://www.a.test/2/'] : q === 'three' ? [] : null));
    const token = await seedToken(mcp, ['research']);
    const { data } = await callTool(token, 'search_web', { queries: ['one', 'two', 'three', 'four', ' ONE'] });
    expect(data.searches.map((s: { query: string; status: string }) => [s.query, s.status])).toEqual([
      ['one', 'found'], ['two', 'found'], ['three', 'empty'], ['four', 'unavailable'],
    ]);
    expect(data.searches[3].reason).toContain('yandex: CAPTCHA');
    expect(data.results.map((r: { url: string; foundBy: number[] }) => [r.url, r.foundBy])).toEqual([
      ['https://a.test/1', [1]], ['https://a.test/2', [1, 2]],
    ]);
  });

  it('points to pages already saved and queries already logged', async () => {
    stubSearxng(() => ['https://a.test/page', 'https://a.test/new']);
    const token = await seedToken(mcp, ['research']);
    const source = await callTool(token, 'save_source', {
      title: 'Forum post', url: 'http://a.test/page#p12', excerpt: 'Karl Exampleson of Testville, a farmer',
    });
    await callTool(token, 'log_search', {
      person_id: 'p-karl', searches: [{ source: 'other', source_label: 'Web search', query: '"Karl  Exampleson"', outcome: 'negative', notes: 'Only namesakes.' }],
    });
    const { data } = await callTool(token, 'search_web', { queries: ['karl exampleson', 'Exampleson farmer'], person_id: 'p-karl' });
    expect(data.results).toEqual([
      expect.objectContaining({ url: 'https://a.test/page', foundBy: [1, 2], savedSourceIds: [source.data.sourceId] }),
      { url: 'https://a.test/new', title: 'https://a.test/new', snippet: 'text', foundBy: [1, 2] },
    ]);
    expect(data.searches[0].loggedBefore).toEqual([expect.objectContaining({ outcome: 'negative', notes: 'Only namesakes.' })]);
    expect(data.searches[1].loggedBefore).toBeUndefined();
  });

  it('asks each site for each query, and refuses too many of them', async () => {
    const asked = stubSearxng((q) => [`https://${q.split('site:')[1]}/x`, 'https://elsewhere.test/x']);
    const token = await seedToken(mcp, ['research']);
    const { data } = await callTool(token, 'search_web', { queries: ['Ковалевский'], sites: ['a.test', 'b.test'] });
    expect(asked.map((p) => p.get('q'))).toEqual(['Ковалевский site:a.test', 'Ковалевский site:b.test']);
    expect(data.results.map((r: { url: string }) => r.url)).toEqual(['https://a.test/x', 'https://b.test/x']);

    const tooMany = await callTool(token, 'search_web', { queries: ['q1', 'q2', 'q3'], sites: ['a.test', 'b.test', 'c.test', 'd.test'] });
    expect(tooMany.isError).toBe(true);
    expect(asked).toHaveLength(2);
    const notAHost = await callTool(token, 'search_web', { queries: ['q1'], sites: ['https://a.test/path'] });
    expect(notAHost.isError).toBe(true);
  });

  it('asks a query with and without quotes separately, because the engine answers them differently', async () => {
    const asked = stubSearxng(() => []);
    await callTool(await seedToken(mcp, ['research']), 'search_web', { queries: ['"Ковалевский" уезд', '«Ковалевский» уезд', 'Ковалевский уезд'] });
    expect(asked.map((p) => p.get('q'))).toEqual(['"Ковалевский" уезд', 'Ковалевский уезд']);
  });

  it('says so when the server has no search backend', async () => {
    vi.stubEnv('SEARXNG_URL', '');
    vi.stubEnv('BRAVE_API_KEY', '');
    const res = await callTool(await seedToken(mcp, ['research']), 'search_web', { queries: ['Exampleson'] });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/your own web search/);
  });

  it('compares pages and queries loosely', () => {
    expect(pageKey('https://www.a.test/x/#p1')).toBe(pageKey('http://a.test/x'));
    expect(pageKey('https://a.test/x?p=1')).not.toBe(pageKey('https://a.test/x?p=2'));
    expect(queryKey(' «Иван  Ковалевский» ')).toBe('иван ковалевский');
  });
});
