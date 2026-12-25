import type {
  HealthStatus,
  ProviderType,
  SearchProvider,
  SearchRequest,
  SearchResult,
} from '../types';
import { ProviderUnavailableError } from '../errors';
import type { WebSearchAdapter } from './types';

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
 * Web search restricted to a fixed list of domains.
 *
 * It wraps a `WebSearchAdapter` (SearXNG or Brave, configured by SEARXNG_URL or
 * BRAVE_API_KEY), prefixes the query with `(site:a OR site:b)` and then drops
 * every result whose host is not on the list.
 *
 * Caveat: SearXNG has no `site:` operator of its own. It forwards the query to
 * the engines enabled on that instance, and only some of them honour `site:`
 * (Google, Bing, DuckDuckGo, Brave and Startpage do; others ignore it). The
 * host filter keeps off-domain results out regardless, but an engine that
 * ignores `site:` will make the answer thin ("empty") rather than wrong.
 * The app never talks to the target sites; only to the search backend.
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

  /** `(site:a OR site:b) "Given Surname" free text`. Empty string when there is nothing to search for. */
  buildQuery(query: SearchRequest): string {
    const name = [query.givenName, query.surname].filter(Boolean).join(' ');
    const terms = [name ? `"${name}"` : '', query.freeText ?? '', query.location ?? '']
      .map((t) => t.trim())
      .filter(Boolean);
    if (terms.length === 0) return '';
    const sites = this.domains.map((d) => `site:${d}`).join(' OR ');
    return `(${sites}) ${terms.join(' ')}`;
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
    const limit = query.limit ?? 20;
    let raw;
    try {
      // Over-fetch: engines that ignore `site:` return off-domain rows we then drop.
      raw = await this.adapter.search(q, Math.max(limit * 3, 20));
    } catch (err) {
      if (err instanceof ProviderUnavailableError) throw err;
      throw new ProviderUnavailableError('web search backend request failed');
    }
    const seen = new Set<string>();
    const out: SearchResult[] = [];
    for (const r of raw) {
      if (!r.url || seen.has(r.url) || !hostMatches(r.url, this.domains)) continue;
      seen.add(r.url);
      out.push({
        providerId: this.id,
        externalId: r.url,
        title: r.title,
        snippet: r.snippet,
        url: r.url,
        recordType: 'online',
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  async healthCheck(): Promise<HealthStatus> {
    try {
      return (await this.adapter.healthCheck()) ? 'healthy' : 'down';
    } catch {
      return 'down';
    }
  }
}
