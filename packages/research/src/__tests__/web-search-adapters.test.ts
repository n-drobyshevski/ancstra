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

  it('does not ask Yandex when the query uses site:', () => {
    expect(enginesFor('(site:forum.vgd.ru OR site:lubgens.eu) "Ковалевский"')).not.toContain('yandex');
    expect(enginesFor('(site:forum.vgd.ru OR site:lubgens.eu) "Ковалевский"')).toContain('seznam');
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
