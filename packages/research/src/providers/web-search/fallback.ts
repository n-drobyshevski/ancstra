import type { WebSearchAdapter, WebSearchResult } from './types';

/** Asks `backup` only when `primary` fails. An empty answer is an answer. */
export class FallbackSearchAdapter implements WebSearchAdapter {
  readonly name: string;

  constructor(
    private readonly primary: WebSearchAdapter,
    private readonly backup: WebSearchAdapter,
  ) {
    this.name = `${primary.name}, then ${backup.name}`;
  }

  async search(query: string, limit?: number): Promise<WebSearchResult[]> {
    try {
      return await this.primary.search(query, limit);
    } catch {
      return this.backup.search(query, limit);
    }
  }

  async healthCheck(): Promise<boolean> {
    return (await this.primary.healthCheck()) || this.backup.healthCheck();
  }
}
