import { afterEach, describe, expect, it, vi } from 'vitest';
import { BraveSearchAdapter } from '../providers/web-search/brave';
import { FallbackSearchAdapter } from '../providers/web-search/fallback';
import { WebSearchProvider } from '../providers/web-search/provider';
import { SearXNGAdapter, enginesFor } from '../providers/web-search/searxng';
import type { WebSearchAdapter } from '../providers/web-search/types';

function mockFetch(body: unknown, status = 200) {
  const fn = vi.fn(async (_url: string) => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fn);
  return fn;
}
const requested = (fn: ReturnType<typeof mockFetch>) => new URL(fn.mock.calls[0]![0]).searchParams;
const hit = { title: 'T', url: 'https://example.com/a', content: 'S' };

afterEach(() => vi.unstubAllGlobals());

describe('SearXNGAdapter', () => {
  it('fails when every engine refused, instead of reporting no results', async () => {
    mockFetch({
      results: [],
      unresponsive_engines: enginesFor('Lincoln').map((e) => [e, 'CAPTCHA']),
    });
    await expect(new SearXNGAdapter('http://sx').search('Lincoln')).rejects.toThrow(/refused.*google: CAPTCHA/);
  });

  it('returns nothing when at least one engine did answer', async () => {
    mockFetch({ results: [], unresponsive_engines: [['google', 'access denied'], ['brave', 'too many requests']] });
    await expect(new SearXNGAdapter('http://sx').search('Lincoln')).resolves.toEqual([]);
  });

  it('asks Yandex in Russian for a Cyrillic query', async () => {
    const fetched = mockFetch({ results: [hit] });
    await new SearXNGAdapter('http://sx').search('Ковалевский genealogy');
    expect(requested(fetched).get('engines')!.split(',')).toContain('yandex');
    expect(requested(fetched).get('engines')!.split(',')).not.toContain('seznam');
    expect(requested(fetched).get('language')).toBe('ru');
  });

  it('asks for each site on its own, since Yandex answers nothing to (site:a OR site:b)', async () => {
    const fetched = vi.fn(async (url: string) => {
      const site = new URL(url).searchParams.get('q')!.split('site:')[1]!;
      return Response.json({ results: [1, 2].map((n) => ({ title: site, url: `https://${site}/${n}`, content: '' })) });
    });
    vi.stubGlobal('fetch', fetched);
    const rows = await new SearXNGAdapter('http://sx').search('Ковалевский', 3, { sites: ['a.test', 'b.test'] });
    const asked = fetched.mock.calls.map(([url]) => new URL(url).searchParams);
    expect(asked.map((p) => p.get('q'))).toEqual(['Ковалевский site:a.test', 'Ковалевский site:b.test']);
    expect(asked.every((p) => p.get('engines')!.split(',').includes('yandex'))).toBe(true);
    // The sites take turns, so the first one does not fill the page.
    expect(rows.map((r) => r.url)).toEqual(['https://a.test/1', 'https://b.test/1', 'https://a.test/2']);
  });

  it('keeps the sites that answered when another failed, and fails when all did', async () => {
    vi.stubGlobal('fetch', async (url: string) =>
      url.includes('a.test') ? new Response('', { status: 500 }) : Response.json({ results: [hit] }));
    const sx = new SearXNGAdapter('http://sx');
    expect(await sx.search('q', 5, { sites: ['a.test', 'b.test'] })).toHaveLength(1);
    await expect(sx.search('q', 5, { sites: ['a.test'] })).rejects.toThrow('HTTP 500');
  });

  it('uses the language it is given', async () => {
    const fetched = mockFetch({ results: [hit] });
    await new SearXNGAdapter('http://sx').search('Kowalewski', 5, { language: 'pl' });
    expect(requested(fetched).get('language')).toBe('pl');
  });

  it('is healthy only when a search returns something', async () => {
    mockFetch({ results: [hit] });
    expect(await new SearXNGAdapter('http://sx').healthCheck()).toBe(true);
    mockFetch({ results: [] });
    expect(await new SearXNGAdapter('http://sx').healthCheck()).toBe(false);
    mockFetch({}, 500);
    expect(await new SearXNGAdapter('http://sx').healthCheck()).toBe(false);
  });
});

describe('BraveSearchAdapter', () => {
  it('never asks for more than the 20 results the API allows', async () => {
    const fetched = mockFetch({ web: { results: [] } });
    await new BraveSearchAdapter('key').search('Lincoln', 60);
    expect(requested(fetched).get('count')).toBe('20');
  });

  it('writes the sites into the query', async () => {
    const fetched = mockFetch({ web: { results: [] } });
    await new BraveSearchAdapter('key').search('Lincoln', 5, { sites: ['a.test', 'b.test'] });
    expect(requested(fetched).get('q')).toBe('(site:a.test OR site:b.test) Lincoln');
  });
});

describe('FallbackSearchAdapter', () => {
  const adapter = (search: WebSearchAdapter['search']): WebSearchAdapter => ({
    name: 'x',
    search,
    healthCheck: async () => true,
  });
  const row = { title: 'B', url: 'https://b', snippet: '' };

  it('asks the backup when the primary fails, and only then', async () => {
    const backup = vi.fn(async () => [row]);
    const failing = adapter(async () => { throw new Error('blocked'); });
    expect(await new FallbackSearchAdapter(failing, adapter(backup)).search('q')).toEqual([row]);

    backup.mockClear();
    expect(await new FallbackSearchAdapter(adapter(async () => []), adapter(backup)).search('q')).toEqual([]);
    expect(backup).not.toHaveBeenCalled();
  });
});

describe('WebSearchProvider.searchStrict', () => {
  it('throws where search() returns an empty list', async () => {
    const provider = new WebSearchProvider({
      name: 'x',
      search: async () => { throw new Error('http://secret-host refused'); },
      healthCheck: async () => false,
    });
    await expect(provider.searchStrict({ surname: 'Smith' })).rejects.toThrow('web search backend request failed');
    await expect(provider.search({ surname: 'Smith' })).resolves.toEqual([]);
  });
});
