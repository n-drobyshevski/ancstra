import { tool } from 'ai';
import { z } from 'zod/v3';
import type { ProviderRegistry } from '@ancstra/research';

interface WebSearchToolResult {
  results: Array<{
    providerId: string;
    title: string;
    url: string;
    snippet: string;
    relevanceScore?: number;
  }>;
  totalResults: number;
  /** Sources that could not be searched. Their silence is not "no records". */
  unavailable?: Array<{ providerId: string; reason: string }>;
}

/**
 * Execute a federated web search across registered providers.
 */
export async function executeSearchWeb(
  registry: ProviderRegistry,
  params: {
    query: string;
    providers?: string[];
    maxResults?: number;
  }
): Promise<WebSearchToolResult> {
  const { query, providers, maxResults = 10 } = params;

  const outcomes = await registry.searchEach({ freeText: query, limit: maxResults }, () => {}, {
    providerIds: providers?.length ? providers : undefined,
  });
  const results = outcomes.flatMap((o) => o.results);
  const unavailable = outcomes
    .filter((o) => o.status !== 'ok')
    .map((o) => ({
      providerId: o.providerId,
      reason: o.status === 'timeout' ? 'timed out' : (o.error ?? 'request failed'),
    }));

  const mapped = results.slice(0, maxResults).map(r => ({
    providerId: r.providerId,
    title: r.title,
    url: r.url,
    snippet: r.snippet,
    relevanceScore: r.relevanceScore,
  }));

  return {
    results: mapped,
    totalResults: mapped.length,
    ...(unavailable.length > 0 ? { unavailable } : {}),
  };
}

/**
 * Create the searchWeb tool bound to a ProviderRegistry instance.
 */
export function createSearchWebTool(registry: ProviderRegistry) {
  return tool({
    description: 'Search the web across multiple genealogy record providers for historical records and information. Sources listed under "unavailable" could not be searched: say so, and do not report them as having no records.',
    inputSchema: z.object({
      query: z.string().describe('Search query text'),
      providers: z.array(z.string()).optional().describe('Sources to search instead of all: web_search, domain_search (the genealogy forum forum.vgd.ru, takes only a surname in quotes), nara, chronicling_america'),
      maxResults: z.number().default(10).describe('Maximum number of results to return'),
    }),
    execute: async (params) => executeSearchWeb(registry, params),
  });
}
