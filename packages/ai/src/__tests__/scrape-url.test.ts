import { describe, expect, it } from 'vitest';
import { PageError } from '@ancstra/research/read-page';
import { createScrapeUrlTool } from '../tools/research/scrape-url';

const read = (reader: NonNullable<Parameters<typeof createScrapeUrlTool>[0]>) =>
  createScrapeUrlTool(reader).execute!({ url: 'https://example.org/' }, { toolCallId: 't', messages: [] } as never);

describe('scrapeUrl', () => {
  it('gives the assistant the page, cut to a length it can read', async () => {
    const out = await read(async (url) => ({ url: String(url), title: 'Любча', description: null, text: 'а'.repeat(50_000) }) as never);
    expect(out).toMatchObject({ title: 'Любча', text: 'а'.repeat(10_000) });
  });
  it('says why a page could not be read', async () => {
    expect(await read(async () => { throw new PageError('refused'); })).toEqual({ error: expect.stringContaining('paste the text') });
    expect(await read(async () => { throw new Error('boom'); })).toEqual({ error: 'The page could not be read.' });
  });
});
