import { describe, expect, it } from 'vitest';
import { ProviderRegistry, type SearchProvider } from '@ancstra/research';
import { executeSearchWeb } from '../tools/research/search-web';

const provider = (id: string, search: SearchProvider['search']): SearchProvider => ({
  id,
  name: id,
  type: 'api',
  search,
  healthCheck: async () => 'healthy',
});
const row = { providerId: 'ok', externalId: '1', title: 'T', snippet: 'S', url: 'https://example.com' };

describe('executeSearchWeb', () => {
  it('tells the model which sources could not be searched', async () => {
    const registry = new ProviderRegistry();
    registry.register(provider('ok', async () => [row]));
    registry.register(provider('web_search', async () => { throw new Error('blocked'); }));

    const out = await executeSearchWeb(registry, { query: 'Kowalski' });

    expect(out.results).toHaveLength(1);
    expect(out.unavailable).toEqual([{ providerId: 'web_search', reason: 'blocked' }]);
  });

  it('leaves unavailable out when everything answered, and honours providers', async () => {
    const registry = new ProviderRegistry();
    registry.register(provider('ok', async () => [row]));
    registry.register(provider('broken', async () => { throw new Error('blocked'); }));

    const out = await executeSearchWeb(registry, { query: 'Kowalski', providers: ['ok'] });

    expect(out).toEqual({ results: [expect.objectContaining({ title: 'T' })], totalResults: 1 });
  });
});
