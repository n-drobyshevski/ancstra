import type { SearchProvider, SearchRequest, SearchResult } from './types';

/**
 * Registry that manages search providers and dispatches federated queries.
 */
export class ProviderRegistry {
  private providers = new Map<string, SearchProvider>();
  private disabledIds = new Set<string>();

  /**
   * Register a search provider.
   */
  register(provider: SearchProvider): void {
    this.providers.set(provider.id, provider);
  }

  /**
   * Get a provider by id.
   */
  get(id: string): SearchProvider | undefined {
    return this.providers.get(id);
  }

  /**
   * Enable or disable a provider.
   */
  setEnabled(id: string, enabled: boolean): void {
    if (enabled) {
      this.disabledIds.delete(id);
    } else {
      this.disabledIds.add(id);
    }
  }

  /**
   * Check if a provider is enabled.
   */
  isEnabled(id: string): boolean {
    return !this.disabledIds.has(id);
  }

  /**
   * List all enabled providers.
   */
  listEnabled(): SearchProvider[] {
    return [...this.providers.values()].filter((p) => !this.disabledIds.has(p.id));
  }

  /**
   * List all registered providers regardless of enabled state.
   */
  listAll(): SearchProvider[] {
    return [...this.providers.values()];
  }

  /**
   * Search every enabled provider in parallel and report each one as soon as
   * it settles, so callers can show fast sources without waiting for slow
   * ones. A provider that takes longer than `timeoutMs` is reported as
   * `timeout` (its late answer is dropped); one that throws is `error`.
   */
  async searchEach(
    query: SearchRequest,
    onSettled: (outcome: ProviderSearchOutcome) => void,
    opts: { timeoutMs?: number } = {},
  ): Promise<ProviderSearchOutcome[]> {
    const timeoutMs = opts.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS;
    return Promise.all(
      this.listEnabled().map(async (provider) => {
        const started = Date.now();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<'timeout'>((resolve) => {
          timer = setTimeout(() => resolve('timeout'), timeoutMs);
        });
        let outcome: ProviderSearchOutcome;
        try {
          const raced = await Promise.race([provider.search(query), timeout]);
          outcome =
            raced === 'timeout'
              ? { providerId: provider.id, providerName: provider.name, status: 'timeout', results: [], durationMs: Date.now() - started }
              : { providerId: provider.id, providerName: provider.name, status: 'ok', results: raced, durationMs: Date.now() - started };
        } catch (err) {
          outcome = {
            providerId: provider.id,
            providerName: provider.name,
            status: 'error',
            results: [],
            durationMs: Date.now() - started,
            error: err instanceof Error ? err.message : String(err),
          };
        } finally {
          clearTimeout(timer);
        }
        onSettled(outcome);
        return outcome;
      }),
    );
  }

  /**
   * Search across all enabled providers and return the merged results.
   * Failing or timed-out providers are skipped (graceful degradation).
   */
  async searchAll(query: SearchRequest, opts: { timeoutMs?: number } = {}): Promise<SearchResult[]> {
    const outcomes = await this.searchEach(query, () => {}, opts);
    return outcomes.flatMap((o) => o.results);
  }
}

/** A provider gets this long before its search is reported as timed out. */
export const DEFAULT_PROVIDER_TIMEOUT_MS = 12_000;

export interface ProviderSearchOutcome {
  providerId: string;
  providerName: string;
  status: 'ok' | 'error' | 'timeout';
  results: SearchResult[];
  durationMs: number;
  error?: string;
}
