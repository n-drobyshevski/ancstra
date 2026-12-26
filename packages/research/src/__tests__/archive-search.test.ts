import { describe, it, expect, vi } from 'vitest';
import { searchArchives } from '../archive-search';
import { ARCHIVE_ACCESS } from '../archive-search/access';
import { RESEARCH_LINKS } from '../links/catalog';
import { ProviderUnavailableError } from '../providers/errors';
import { DomainSearchProvider, hostMatches } from '../providers/web-search/domain-search';
import { WikiTreeProvider } from '../providers/wikitree/provider';
import { NARAProvider } from '../providers/nara/provider';
import type { SearchProvider, SearchRequest, SearchResult } from '../providers/types';
import type { WebSearchAdapter } from '../providers/web-search/types';

const noWait = { acquire: async () => {} };
const limiters = { nara: noWait, chronicling_america: noWait, wikitree: noWait, a: noWait, b: noWait, c: noWait };

function hit(providerId: string, n: number): SearchResult {
  return { providerId, externalId: `${providerId}-${n}`, title: `Hit ${n}`, snippet: 's', url: `https://example.test/${providerId}/${n}` };
}

function fake(id: string, impl: (q: SearchRequest) => Promise<SearchResult[]>): SearchProvider {
  return { id, name: id.toUpperCase(), type: 'api', search: impl, searchStrict: impl, healthCheck: async () => 'healthy' };
}

describe('access survey map', () => {
  it('has a verdict for every catalogue entry and nothing extra', () => {
    expect(Object.keys(ARCHIVE_ACCESS).sort()).toEqual(RESEARCH_LINKS.map((l) => l.id).sort());
  });

  it('automates only what the survey allows', () => {
    const automated = Object.entries(ARCHIVE_ACCESS).filter(([, a]) => a.verdict === 'automate').map(([id]) => id);
    expect(automated).toEqual(['wikitree']);
  });
});

describe('searchArchives', () => {
  it('one provider throwing does not break the others, and statuses are right', async () => {
    const a = fake('a', async () => [hit('a', 1), hit('a', 2)]);
    const b = fake('b', async () => []);
    const c = fake('c', async () => {
      throw new ProviderUnavailableError('HTTP 500');
    });
    const out = await searchArchives([a, b, c], { query: 'Nowak' }, { limiters });
    const by = Object.fromEntries(out.sources.map((s) => [s.id, s]));
    expect(by.a).toMatchObject({ status: 'found', count: 2, kind: 'automated' });
    expect(by.b).toMatchObject({ status: 'empty', count: 0 });
    expect(by.c).toMatchObject({ status: 'unavailable', reason: 'HTTP 500' });
    expect(out.results.map((r) => r.providerId)).toEqual(['a', 'a']);
    expect(out.totalResults).toBe(2);
  });

  it('does not leak unknown error text', async () => {
    const c = fake('c', async () => {
      throw new Error('boom https://secret.test/?key=abc');
    });
    const out = await searchArchives([c], { query: 'Nowak' }, { limiters });
    expect(out.sources[0]).toMatchObject({ status: 'unavailable', reason: 'request failed' });
    expect(JSON.stringify(out)).not.toContain('secret');
  });

  it('reports a timeout as unavailable', async () => {
    const slow = fake('a', () => new Promise(() => {}));
    const out = await searchArchives([slow], { query: 'Nowak' }, { limiters, timeoutMs: 20 });
    expect(out.sources[0]).toMatchObject({ status: 'unavailable', reason: 'timed out' });
  });

  it('marks a provider asked for but not configured as unavailable', async () => {
    const out = await searchArchives([fake('a', async () => [])], { query: 'Nowak', providers: ['domain_search'] }, { limiters });
    expect(out.sources).toEqual([
      expect.objectContaining({ id: 'domain_search', status: 'unavailable', reason: 'not configured on this server' }),
    ]);
  });

  it('gives no manual links without a region, and says so', async () => {
    const out = await searchArchives([], { query: 'Nowak', surname: 'Nowak' });
    expect(out.sources).toEqual([]);
    expect(out.warnings.join(' ')).toMatch(/region/);
  });

  it('returns prefilled manual links for the region, plus global, and no other region', async () => {
    const out = await searchArchives([], { query: 'Jan Kowalewski', givenName: 'Jan', surname: 'Kowalewski', birthYear: 1890, region: 'pl' });
    const ids = out.sources.map((s) => s.id);
    expect(ids).toContain('szukajwarchiwach');
    expect(ids).toContain('geneteka');
    expect(ids).toContain('familysearch'); // global
    expect(ids).not.toContain('janka'); // by-lt
    expect(ids).not.toContain('obd-memorial'); // ru-ua
    expect(ids).not.toContain('google'); // web search engines are never listed
    expect(out.sources.every((s) => s.status === 'manual')).toBe(true);
    const fsearch = out.sources.find((s) => s.id === 'familysearch')!;
    expect(fsearch).toMatchObject({ access: 'blocked', prefilled: true });
    expect(fsearch.url).toContain('Kowalewski');
    const sza = out.sources.find((s) => s.id === 'szukajwarchiwach')!;
    expect(sza).toMatchObject({ access: 'manual', prefilled: false });
    expect(sza.url).toBe('https://www.szukajwarchiwach.gov.pl/');
  });

  it('prefills ru-ua links and keeps robots-blocked ones as blocked', async () => {
    const out = await searchArchives([], { query: 'x', givenName: 'Ivan', surname: 'Petrov', birthYear: 1900, region: 'ru-ua' });
    const obd = out.sources.find((s) => s.id === 'obd-memorial')!;
    expect(obd).toMatchObject({ access: 'manual', prefilled: true });
    expect(obd.url).toContain('Petrov');
    expect(out.sources.find((s) => s.id === 'pamyat-naroda')).toMatchObject({ access: 'blocked' });
    expect(out.sources.find((s) => s.id === 'vgd-forum')).toMatchObject({ access: 'blocked' });
    expect(out.sources.find((s) => s.id === 'podvig-naroda')).toMatchObject({ surveyed: false });
  });

  it('opens home pages and warns when no name was supplied', async () => {
    const out = await searchArchives([], { query: 'x', region: 'by-lt' });
    expect(out.sources.every((s) => s.prefilled === false)).toBe(true);
    expect(out.warnings.join(' ')).toMatch(/home page/);
  });

  it('builds variant links and variant queries only from caller-supplied spellings', async () => {
    const seen: SearchRequest[] = [];
    const a = fake('a', async (q) => {
      seen.push(q);
      return [];
    });
    const out = await searchArchives(
      [a],
      { query: 'Jan Kovalevsky', givenName: 'Jan', surname: 'Kovalevsky', surnameVariants: ['Kowalewski', 'kovalevsky', ' ', 'Kovalevskij'], region: 'by-lt' },
      { limiters },
    );
    expect(seen.map((q) => q.surname ?? q.freeText)).toEqual(['Jan Kovalevsky', 'Kowalewski', 'Kovalevskij']);
    const janka = out.sources.find((s) => s.id === 'janka')!;
    expect(janka.variantUrls?.map((v) => v.surname)).toEqual(['Kowalewski', 'Kovalevskij']);
    expect(janka.variantUrls?.[0]!.url).toContain('Kowalewski');
  });

  it('never invents variants when none are given', async () => {
    const seen: SearchRequest[] = [];
    const a = fake('a', async (q) => {
      seen.push(q);
      return [];
    });
    await searchArchives([a], { query: 'Nowak', surname: 'Nowak' }, { limiters });
    expect(seen).toHaveLength(1);
  });

  it('skips US-only providers for a non-US region unless asked for by name', async () => {
    const nara = fake('nara', async () => [hit('nara', 1)]);
    const wt = fake('wikitree', async () => []);
    const skippedRun = await searchArchives([nara, wt], { query: 'x', region: 'by-lt' }, { limiters });
    expect(skippedRun.sources.filter((s) => s.kind === 'automated').map((s) => s.id)).toEqual(['wikitree']);
    expect(skippedRun.skipped[0]).toMatchObject({ id: 'nara' });
    const forced = await searchArchives([nara, wt], { query: 'x', region: 'by-lt', providers: ['nara'] }, { limiters });
    expect(forced.sources.find((s) => s.id === 'nara')).toMatchObject({ status: 'found' });
  });

  it('falls back to the WikiTree link when its provider is unavailable', async () => {
    const wt = fake('wikitree', async () => {
      throw new ProviderUnavailableError('WikiTree answered HTTP 503');
    });
    const out = await searchArchives([wt], { query: 'x', givenName: 'A', surname: 'B', region: 'global' }, { limiters });
    expect(out.sources.find((s) => s.id === 'wikitree' && s.kind === 'automated')).toMatchObject({ status: 'unavailable' });
    expect(out.sources.find((s) => s.id === 'wikitree' && s.kind === 'manual')).toMatchObject({ status: 'manual', prefilled: true });
  });

  it('does not duplicate the WikiTree link when the provider answered', async () => {
    const wt = fake('wikitree', async () => []);
    const out = await searchArchives([wt], { query: 'x', region: 'global' }, { limiters });
    expect(out.sources.filter((s) => s.id === 'wikitree')).toHaveLength(1);
  });

  it('spaces requests through the limiter, once per query', async () => {
    const acquire = vi.fn(async () => {});
    const a = fake('a', async () => []);
    await searchArchives([a], { query: 'x', surname: 'Nowak', surnameVariants: ['Novak'] }, { limiters: { a: { acquire } } });
    expect(acquire).toHaveBeenCalledTimes(2);
  });
});

describe('real providers with mocked fetch', () => {
  it('NARA without a key is unavailable, not empty', async () => {
    const saved = process.env['NARA_API_KEY'];
    delete process.env['NARA_API_KEY'];
    try {
      const out = await searchArchives([new NARAProvider()], { query: 'Smith' }, { limiters });
      expect(out.sources[0]).toMatchObject({ id: 'nara', status: 'unavailable', reason: 'NARA_API_KEY is not configured' });
    } finally {
      if (saved !== undefined) process.env['NARA_API_KEY'] = saved;
    }
  });

  it('WikiTree HTTP 503 is unavailable; a 200 with no rows is empty; both send the honest User-Agent', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    try {
      f.mockResolvedValueOnce({ ok: false, status: 503 });
      const down = await searchArchives([new WikiTreeProvider()], { query: 'Smith', surname: 'Smith' }, { limiters });
      expect(down.sources[0]).toMatchObject({ status: 'unavailable', reason: 'WikiTree answered HTTP 503' });
      f.mockResolvedValueOnce({ ok: true, status: 200, json: async () => [{ searchResults: [] }] });
      const empty = await searchArchives([new WikiTreeProvider()], { query: 'Smith', surname: 'Smith' }, { limiters });
      expect(empty.sources[0]).toMatchObject({ status: 'empty' });
      const headers = (f.mock.calls[0]![1] as RequestInit).headers as Record<string, string>;
      expect(headers['User-Agent']).toMatch(/^AncstraResearchBot\//);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('the legacy search() still returns [] on failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('net')));
    try {
      expect(await new WikiTreeProvider().search({ surname: 'Smith' })).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('DomainSearchProvider', () => {
  function adapter(rows: Array<{ title: string; url: string; snippet: string }>): WebSearchAdapter & { search: ReturnType<typeof vi.fn> } {
    return { name: 'Mock', search: vi.fn(async () => rows), healthCheck: async () => true };
  }

  it('asks for the quoted surname alone and passes the sites to the backend', async () => {
    const ad = adapter([]);
    const p = new DomainSearchProvider(ad, ['forum.vgd.ru', 'lubgens.eu']);
    await p.searchStrict({ givenName: 'Jan', surname: 'Nowak', freeText: 'Gomel' });
    expect(ad.search.mock.calls[0]![0]).toBe('"Nowak"');
    expect(ad.search.mock.calls[0]![2]).toMatchObject({ sites: ['forum.vgd.ru', 'lubgens.eu'] });
  });

  it('keeps only the quoted words of a typed query, or all of it when nothing is quoted', async () => {
    const ad = adapter([]);
    const p = new DomainSearchProvider(ad);
    await p.searchStrict({ freeText: '"Ковалевский" Игуменский уезд 1850' });
    await p.searchStrict({ freeText: 'Ковалевский Игуменский уезд' });
    expect(ad.search.mock.calls.map((c) => c[0])).toEqual(['"Ковалевский"', 'Ковалевский Игуменский уезд']);
  });

  it('drops results from other hosts (engines that ignore site:) and duplicates', async () => {
    const ad = adapter([
      { title: 'a', url: 'https://forum.vgd.ru/topic/1', snippet: '' },
      { title: 'dup', url: 'https://forum.vgd.ru/topic/1', snippet: '' },
      { title: 'off', url: 'https://example.test/x', snippet: '' },
      { title: 'tricky', url: 'https://forum.vgd.ru.evil.test/x', snippet: '' },
      { title: 'sub', url: 'https://www.lubgens.eu/p', snippet: '' },
    ]);
    const p = new DomainSearchProvider(ad, ['forum.vgd.ru', 'lubgens.eu']);
    const rows = await p.searchStrict({ freeText: 'Nowak' });
    expect(rows.map((r) => r.url)).toEqual(['https://forum.vgd.ru/topic/1', 'https://www.lubgens.eu/p']);
    expect(rows[0]!.providerId).toBe('domain_search');
  });

  it('throws unavailable when the backend fails, but search() stays quiet', async () => {
    const ad = adapter([]);
    ad.search.mockRejectedValue(new Error('SearXNG search failed: 429'));
    const p = new DomainSearchProvider(ad);
    await expect(p.searchStrict({ freeText: 'x' })).rejects.toBeInstanceOf(ProviderUnavailableError);
    expect(await p.search({ freeText: 'x' })).toEqual([]);
  });

  it('does not call the backend with an empty query', async () => {
    const ad = adapter([]);
    await new DomainSearchProvider(ad).searchStrict({});
    expect(ad.search).not.toHaveBeenCalled();
  });

  it('hostMatches only accepts the host or its subdomains', () => {
    expect(hostMatches('https://a.example.test/x', ['example.test'])).toBe(true);
    expect(hostMatches('https://badexample.test/x', ['example.test'])).toBe(false);
    expect(hostMatches('not a url', ['example.test'])).toBe(false);
  });
});
