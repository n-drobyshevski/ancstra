import type {
  SearchProvider,
  SearchRequest,
  SearchResult,
  HealthStatus,
  ProviderType,
} from '../types';
import { ProviderUnavailableError } from '../errors';
import type { WebSearchAdapter } from './types';
import { SearXNGAdapter } from './searxng';
import { BraveSearchAdapter } from './brave';
import { FallbackSearchAdapter } from './fallback';
import { buildGenealogyQuery } from './query';

export class WebSearchProvider implements SearchProvider {
  readonly id = 'web_search';
  readonly name = 'Web Search';
  readonly type: ProviderType = 'web_search';

  constructor(private readonly adapter: WebSearchAdapter) {}

  async search(query: SearchRequest): Promise<SearchResult[]> {
    try {
      return await this.searchStrict(query);
    } catch {
      return [];
    }
  }

  async searchStrict(query: SearchRequest): Promise<SearchResult[]> {
    const searchQuery = this.buildGenealogyQuery(query);
    if (!searchQuery) return [];

    let rawResults;
    try {
      rawResults = await this.adapter.search(searchQuery, query.limit ?? 20);
    } catch (err) {
      if (err instanceof ProviderUnavailableError) throw err;
      throw new ProviderUnavailableError('web search backend request failed');
    }
    return this.deduplicateByUrl(rawResults.map((r) => this.mapResult(r)));
  }

  async healthCheck(): Promise<HealthStatus> {
    try {
      const healthy = await this.adapter.healthCheck();
      return healthy ? 'healthy' : 'down';
    } catch {
      return 'down';
    }
  }

  /**
   * Build a genealogy-focused search query string.
   */
  buildGenealogyQuery(query: SearchRequest): string {
    return buildGenealogyQuery(query);
  }

  private mapResult(result: {
    title: string;
    url: string;
    snippet: string;
  }): SearchResult {
    return {
      providerId: this.id,
      externalId: result.url,
      title: result.title,
      snippet: result.snippet,
      url: result.url,
      recordType: 'online',
    };
  }

  private deduplicateByUrl(results: SearchResult[]): SearchResult[] {
    const seen = new Set<string>();
    return results.filter((r) => {
      if (seen.has(r.url)) return false;
      seen.add(r.url);
      return true;
    });
  }
}

/**
 * Factory: create a WebSearchProvider based on available environment variables.
 * With both SEARXNG_URL and BRAVE_API_KEY set, Brave answers when SearXNG can't.
 * Returns null if neither is configured.
 */
export function createWebSearchProvider(): WebSearchProvider | null {
  const adapter = createWebSearchAdapter();
  return adapter ? new WebSearchProvider(adapter) : null;
}

/** The adapter behind `createWebSearchProvider`, for wrappers such as DomainSearchProvider. */
export function createWebSearchAdapter(): WebSearchAdapter | null {
  // Trim: values copied from a dashboard or `vercel env pull` can carry a
  // trailing newline, which turns every request URL invalid and, since
  // search() swallows errors, shows up only as "no results".
  const searxngUrl = process.env['SEARXNG_URL']?.trim().replace(/\/+$/, '');
  const braveApiKey = process.env['BRAVE_API_KEY']?.trim();
  const searxng = searxngUrl ? new SearXNGAdapter(searxngUrl) : null;
  const brave = braveApiKey ? new BraveSearchAdapter(braveApiKey) : null;
  if (searxng && brave) return new FallbackSearchAdapter(searxng, brave);
  return searxng ?? brave;
}
