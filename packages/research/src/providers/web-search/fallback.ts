import type { WebSearchAdapter, WebSearchOptions, WebSearchResult } from './types';

/** Asks `backup` only when `primary` fails. An empty answer is an answer. */
export class FallbackSearchAdapter implements WebSearchAdapter {
  readonly name: string;

  constructor(
    private readonly primary: WebSearchAdapter,
    private readonly backup: WebSearchAdapter,
  ) {
    this.name = `${primary.name}, then ${backup.name}`;
  }

  async search(query: string, limit?: number, options?: WebSearchOptions): Promise<WebSearchResult[]> {
    try {
      return await this.primary.search(query, limit, options);
    } catch {
      return this.backup.search(query, limit, options);
    }
  }

  async healthCheck(): Promise<boolean> {
    return (await this.primary.healthCheck()) || this.backup.healthCheck();
  }
}
