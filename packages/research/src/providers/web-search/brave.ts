import { ProviderUnavailableError } from '../errors';
import type { WebSearchAdapter, WebSearchOptions, WebSearchResult } from './types';

const BRAVE_API_BASE = 'https://api.search.brave.com/res/v1/web/search';
/** The API rejects a larger `count` with HTTP 422. */
const BRAVE_MAX_COUNT = 20;
const REQUEST_TIMEOUT_MS = 10_000;

interface BraveSearchResult {
  title?: string;
  url?: string;
  description?: string;
}

interface BraveSearchResponse {
  web?: {
    results?: BraveSearchResult[];
  };
}

export class BraveSearchAdapter implements WebSearchAdapter {
  readonly name = 'Brave Search';

  constructor(private readonly apiKey: string) {}

  async search(query: string, limit = 20, { sites, language }: WebSearchOptions = {}): Promise<WebSearchResult[]> {
    const scope = sites?.length ? `(${sites.map((s) => `site:${s}`).join(' OR ')}) ` : '';
    const params = new URLSearchParams({
      q: scope + query,
      count: String(Math.min(limit, BRAVE_MAX_COUNT)),
    });
    if (language) params.set('search_lang', language);

    const res = await fetch(`${BRAVE_API_BASE}?${params.toString()}`, {
      headers: {
        Accept: 'application/json',
        'X-Subscription-Token': this.apiKey,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!res.ok) {
      throw new ProviderUnavailableError(`Brave Search answered HTTP ${res.status}`);
    }

    const data = (await res.json()) as BraveSearchResponse;
    const results = data.web?.results ?? [];

    return results.map((r) => ({
      title: r.title ?? '',
      url: r.url ?? '',
      snippet: r.description ?? '',
    }));
  }

  async healthCheck(): Promise<boolean> {
    try {
      const res = await fetch(`${BRAVE_API_BASE}?q=test&count=1`, {
        headers: {
          Accept: 'application/json',
          'X-Subscription-Token': this.apiKey,
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}
