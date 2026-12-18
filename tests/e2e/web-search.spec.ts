import { test, expect } from '@playwright/test';
import { createFamily, signUp, uniqueEmail } from './helpers';

// Web search is only registered when SEARXNG_URL (or BRAVE_API_KEY) is set for
// the server. apps/web/.env.local sets SEARXNG_URL; Next loads it on its own,
// so this spec runs unless E2E_SKIP_WEB_SEARCH is set (e.g. in CI without it).
test.skip(!!process.env.E2E_SKIP_WEB_SEARCH, 'web search disabled for this run');

test.describe('Web search', () => {
  test('returns web results through the research search API', async ({ page }) => {
    test.setTimeout(120_000); // a sleeping SearXNG container can take a while
    await signUp(page, { name: 'E2E Searcher', email: uniqueEmail('search') });
    await createFamily(page, 'E2E Search Family');

    const res = await page.request.get('/api/research/search', {
      params: { q: 'Abraham Lincoln genealogy', providers: 'web_search', limit: '10' },
      timeout: 90_000,
    });
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { results: { providerId: string; url: string; title: string }[] };
    expect(body.results.length).toBeGreaterThan(0);
    for (const r of body.results) {
      expect(r.providerId).toBe('web_search');
      expect(r.url).toMatch(/^https?:\/\//);
    }
  });
});
