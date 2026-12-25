import { ProviderUnavailableError } from '../errors';
import type { WebSearchAdapter, WebSearchResult } from './types';

interface SearXNGResult {
  title?: string;
  url?: string;
  content?: string;
}

interface SearXNGResponse {
  results?: SearXNGResult[];
  /** `[engine, reason]` for each engine that failed, e.g. `["brave", "Suspended: too many requests"]`. */
  unresponsive_engines?: [string, string][];
}

const REQUEST_TIMEOUT_MS = 10_000;

/**
 * General engines, tried on every query. They block datacenter addresses on
 * and off (captcha, 403, 429), so they are a bonus rather than a given. Bing
 * is left out: when it blocks us it answers "no results" instead of failing.
 */
const GENERAL_ENGINES = ['google', 'duckduckgo', 'brave', 'startpage'];

/**
 * Engines to ask for a query. Named explicitly because SearXNG has the two
 * that do answer servers, Yandex and Seznam, switched off by default.
 * - Yandex indexes Russian-language genealogy best but answers nothing to `site:`.
 * - Seznam understands `site:`, but its Cyrillic results are noise.
 */
export function enginesFor(query: string): string[] {
  if (/\bsite:/i.test(query)) return [...GENERAL_ENGINES, 'seznam'];
  if (/\p{Script=Cyrillic}/u.test(query)) return [...GENERAL_ENGINES, 'yandex'];
  return [...GENERAL_ENGINES, 'yandex', 'seznam'];
}

export class SearXNGAdapter implements WebSearchAdapter {
  readonly name = 'SearXNG';

  constructor(private readonly baseUrl: string) {}

  async search(query: string, limit = 20): Promise<WebSearchResult[]> {
    const engines = enginesFor(query);
    const params = new URLSearchParams({
      q: query,
      format: 'json',
      pageno: '1',
      engines: engines.join(','),
    });
    // Without it the instance's default (English) applies, and Yandex ranks
    // LinkedIn above the genealogy forums for a Russian surname.
    if (/\p{Script=Cyrillic}/u.test(query)) params.set('language', 'ru');

    const res = await fetch(`${this.baseUrl}/search?${params.toString()}`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new ProviderUnavailableError(`SearXNG answered HTTP ${res.status}`);
    }

    const data = (await res.json()) as SearXNGResponse;
    const results = data.results ?? [];

    // SearXNG answers 200 with no results when every engine refused it. That
    // is "could not search", not "nothing found".
    if (results.length === 0) {
      const failed = new Map(data.unresponsive_engines ?? []);
      if (engines.every((e) => failed.has(e))) {
        const reasons = engines.map((e) => `${e}: ${failed.get(e)}`).join(', ');
        throw new ProviderUnavailableError(`every search engine refused the request (${reasons})`);
      }
    }

    return results.slice(0, limit).map((r) => ({
      title: r.title ?? '',
      url: r.url ?? '',
      snippet: r.content ?? '',
    }));
  }

  /** Healthy means a search returns something, not that the server is up. */
  async healthCheck(): Promise<boolean> {
    try {
      return (await this.search('genealogy', 1)).length > 0;
    } catch {
      return false;
    }
  }
}
