import type {
  HealthStatus,
  ProviderType,
  SearchProvider,
  SearchRequest,
  SearchResult,
} from '../types';
import { ProviderUnavailableError } from '../errors';
import { quotedWords } from './query';
import type { WebSearchAdapter, WebSearchOptions, WebSearchResult } from './types';

/**
 * Forums and memory-book sites whose own search is closed to automation
 * (robots.txt or captcha) but whose pages general search engines index.
 * Hosts only, no scheme or path.
 */
export const DEFAULT_DOMAIN_SEARCH_DOMAINS = ['forum.vgd.ru', 'lubgens.eu', 'ru.openlist.wiki'] as const;

export function hostMatches(url: string, domains: readonly string[]): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return domains.some((d) => host === d || host.endsWith(`.${d}`));
}

/**
 * One web search: results without a URL, repeats and, with `sites`, anything
 * hosted elsewhere are dropped. Engines may ignore the site restriction, so an
 * empty answer is weak evidence that a site holds nothing.
 */
export async function searchWeb(
  adapter: WebSearchAdapter,
  { query, limit = 20, sites, language }: { query: string; limit?: number } & WebSearchOptions,
): Promise<WebSearchResult[]> {
  let rows: WebSearchResult[];
  try {
    // Over-fetch: rows from other hosts are dropped below.
    rows = await adapter.search(query, sites?.length ? Math.max(limit * 3, 20) : limit, { sites, language });
  } catch (err) {
    if (err instanceof ProviderUnavailableError) throw err;
    throw new ProviderUnavailableError('web search backend request failed');
  }
  const seen = new Set<string>();
  return rows
    .filter((r) => {
      if (!r.url || seen.has(r.url) || (sites?.length && !hostMatches(r.url, sites))) return false;
      seen.add(r.url);
      return true;
    })
    .slice(0, limit);
}

/**
 * Web search restricted to a fixed list of domains. The app never talks to the
 * target sites, only to the search backend (SEARXNG_URL or BRAVE_API_KEY).
 */
export class DomainSearchProvider implements SearchProvider {
  readonly id = 'domain_search';
  readonly name: string;
  readonly type: ProviderType = 'web_search';
  readonly domains: readonly string[];

  constructor(
    private readonly adapter: WebSearchAdapter,
    domains: readonly string[] = DEFAULT_DOMAIN_SEARCH_DOMAINS,
  ) {
    this.domains = domains.map((d) => d.toLowerCase());
    this.name = `Forums and memory books (${this.domains.join(', ')})`;
  }

  /**
   * The surname alone, in quotes: with a place or a year as well, Yandex
   * answers with pages of the forum that name neither. Free text without a
   * quoted word goes out as written. Empty string: nothing to search for.
   */
  buildQuery(query: SearchRequest): string {
    const surnames = query.surname?.trim() ? [query.surname.trim()] : quotedWords(query.freeText ?? '');
    if (surnames.length > 0) return surnames.map((s) => `"${s}"`).join(' ');
    return [query.givenName, query.freeText, query.location].map((t) => t?.trim()).filter(Boolean).join(' ');
  }

  async search(query: SearchRequest): Promise<SearchResult[]> {
    try {
      return await this.searchStrict(query);
    } catch {
      return [];
    }
  }

  async searchStrict(query: SearchRequest): Promise<SearchResult[]> {
    const q = this.buildQuery(query);
    if (!q) return [];
    const rows = await searchWeb(this.adapter, { query: q, limit: query.limit, sites: this.domains });
    return rows.map((r) => ({
      providerId: this.id,
      externalId: r.url,
      title: r.title,
      snippet: r.snippet,
      url: r.url,
      recordType: 'online',
    }));
  }

  async healthCheck(): Promise<HealthStatus> {
    try {
      return (await this.adapter.healthCheck()) ? 'healthy' : 'down';
    } catch {
      return 'down';
    }
  }
}
