import type {
  SearchProvider,
  SearchRequest,
  SearchResult,
  HealthStatus,
  ProviderType,
} from '../types';
import type { WebSearchAdapter } from './types';
import { SearXNGAdapter } from './searxng';
import { BraveSearchAdapter } from './brave';
import { buildGenealogyQuery } from './query';

export class WebSearchProvider implements SearchProvider {
  readonly id = 'web_search';
  readonly name = 'Web Search';
  readonly type: ProviderType = 'web_search';

  constructor(private readonly adapter: WebSearchAdapter) {}

  async search(query: SearchRequest): Promise<SearchResult[]> {
    try {
      const searchQuery = this.buildGenealogyQuery(query);
      if (!searchQuery) return [];

      const limit = query.limit ?? 20;
      const rawResults = await this.adapter.search(searchQuery, limit);

      const mapped = rawResults.map((r) => this.mapResult(r));
      return this.deduplicateByUrl(mapped);
    } catch {
      return [];
    }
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
 * Checks SEARXNG_URL first, then BRAVE_API_KEY.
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
  if (searxngUrl) return new SearXNGAdapter(searxngUrl);

  const braveApiKey = process.env['BRAVE_API_KEY']?.trim();
  if (braveApiKey) return new BraveSearchAdapter(braveApiKey);

  return null;
}
