/**
 * A single result from a web search engine.
 */
export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface WebSearchOptions {
  /** Hosts to search in; each backend writes the restriction its own way. Subdomains count. */
  sites?: readonly string[];
  /** Language of the results, e.g. "ru" or "pl". Default: Russian for a Cyrillic query, else the backend's own. */
  language?: string;
}

/**
 * Adapter interface for pluggable web search backends.
 */
export interface WebSearchAdapter {
  readonly name: string;

  /**
   * Run a search query and return results.
   */
  search(query: string, limit?: number, options?: WebSearchOptions): Promise<WebSearchResult[]>;

  /**
   * Check if the search backend is reachable.
   */
  healthCheck(): Promise<boolean>;
}
