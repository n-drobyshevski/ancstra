import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { createFamily, signUp, uniqueEmail } from './helpers';

// Web search is only registered when the server has SEARXNG_URL or
// BRAVE_API_KEY. The dev server reads them from apps/web/.env.local, which
// this process does not load, so look there too. CI has neither: skip.
function webSearchConfigured() {
  if (process.env.SEARXNG_URL?.trim() || process.env.BRAVE_API_KEY?.trim()) return true;
  try {
    const env = fs.readFileSync(path.resolve(__dirname, '../../apps/web/.env.local'), 'utf8');
    return /^(SEARXNG_URL|BRAVE_API_KEY)=\S/m.test(env);
  } catch {
    return false;
  }
}

test.skip(!webSearchConfigured(), 'no web search backend configured (SEARXNG_URL / BRAVE_API_KEY)');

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
