import { describe, expect, it } from 'vitest';
import { createSuggestSearchesTool } from '../tools/research/suggest-searches';

const ask = (suggest: Parameters<typeof createSuggestSearchesTool>[0]) =>
  createSuggestSearchesTool(suggest).execute!({ personId: 'p' }, { toolCallId: 't', messages: [] } as never);

describe('suggestSearches', () => {
  it('passes on the searches, and says why there are none', async () => {
    const suggestions = [{ query: '"Вербицкий" Любча' }];
    expect(await ask(async () => suggestions)).toEqual({ suggestions });
    expect(await ask(async () => [])).toMatchObject({ suggestions: [], note: expect.stringContaining('living') });
    expect(await ask(async () => null)).toMatchObject({ error: expect.any(String) });
  });
});
